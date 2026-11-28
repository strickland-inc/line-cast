// LINE ログインの入口と戻り（`GET /auth/line`、`GET /auth/oauth`、`GET /auth/callback`）。
// state には署名と期限を付ける（state.ts）。中の uid は users に有るときだけ結ぶ。
import { lineAccounts } from '@schema';
import { db, eq } from 'void/db';
import { env } from 'void/env';
import { getActiveEntryRouteByRefCode, getTrackedLinkById } from '../acquisition';
import { getFriendById, getFriendByLineUserId, mergeFriendMetadata, recordFollow, setFriendFirstTrackedLinkIfNull, type FriendRow } from '../friends';
import {
  exchangeLoginCode,
  getLineAccount,
  getLoginProfile,
  LINE_LOGIN_AUTHORIZE_URL,
  LineClient,
  resolveSenderForFriend,
  sendAndLog,
  verifyIdToken,
} from '../line';
import { buildIntroMessage, getMessageTemplateById } from '../messages';
import { enrollFriendInScenario, hasEnrollment, listFriendAddScenarios, pushImmediateFirstStep } from '../scenarios';
import { getLineAccountByChannelId } from '../tags';
import {
  applyRefAttribution,
  applyXHarnessRef,
  isXHarnessRef,
  linkInstagram,
  recordRefTracking,
  setFriendRefCodeIfNull,
  workerUrl,
  type Defer,
} from './attribution';
import { liffIdFromUrl, resolveLoginDestination, resolveOAuthDestination } from './destination';
import { html, redirectTo, text, type PageOutcome } from './outcome';
import { completionPage, detectDevice, errorPage, loginUnconfiguredPage, POOL_UNAVAILABLE_TEXT, qrPage } from './pages';
import { decodeOAuthState, emptyOAuthState, encodeOAuthState, type OAuthState } from './state';
import { createUser, getUserIdByEmail, linkFriendToUser, userExists } from './users';

export type QueryReader = (key: string) => string;

/**
 * LIFF は追加のパスとクエリを `liff.state` に入れる。直接のクエリが無ければ、その中のクエリから読む
 * （`liff.state` が絶対 URL のときは読まない。空の直接の値はそれを優先する）。
 */
export function createLiffQueryReader(readDirect: (key: string) => string | undefined): QueryReader {
  const state = (readDirect('liff.state') ?? '').split('#', 1)[0]!;
  const queryStart = state.indexOf('?');
  const hasAuthority = /^\s*(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(state);
  const stateParams = new URLSearchParams(!hasAuthority && queryStart >= 0 ? state.slice(queryStart) : '');
  return (key) => readDirect(key) ?? stateParams.get(key) ?? '';
}

const AD_KEYS = ['gclid', 'fbclid', 'twclid', 'ttclid'] as const;

function readStateInput(q: QueryReader): Omit<OAuthState, 'account'> & { accountParam: string; pool: string } {
  return {
    ref: q('ref'),
    redirect: q('redirect'),
    form: q('form'),
    gate: q('gate'),
    xh: q('xh'),
    gclid: q('gclid'),
    fbclid: q('fbclid'),
    twclid: q('twclid'),
    ttclid: q('ttclid'),
    utmSource: q('utm_source'),
    utmMedium: q('utm_medium'),
    utmCampaign: q('utm_campaign'),
    accountParam: q('account'),
    uid: q('uid'),
    ig: q('ig'),
    iga: q('iga'),
    igan: q('igan'),
    pool: q('pool'),
  };
}

async function buildAuthorizeUrl(origin: string, channelId: string, state: OAuthState): Promise<string> {
  const url = new URL(LINE_LOGIN_AUTHORIZE_URL);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', channelId);
  url.searchParams.set('redirect_uri', `${origin}/auth/callback`);
  url.searchParams.set('scope', 'profile openid email');
  url.searchParams.set('bot_prompt', 'aggressive');
  url.searchParams.set('state', await encodeOAuthState(state));
  return url.toString();
}

function toState(input: ReturnType<typeof readStateInput>, account: string): OAuthState {
  const { accountParam: _a, pool: _p, ...rest } = input;
  return { ...rest, account };
}

/**
 * `GET /auth/line`。スマートフォン: (a) `account` と、`uid`・`redirect`・`xh:` の ref のどれかがあれば LINE ログインへ、
 * (b) ref があれば `/r/<ref>` へ、(c) それ以外は LIFF へ。PC: LIFF の URL の QR。
 */
export async function startFriendAdd(input: { url: URL; userAgent: string | undefined }): Promise<PageOutcome> {
  const q: QueryReader = (key) => input.url.searchParams.get(key) ?? '';
  const params = readStateInput(q);
  const dest = await resolveLoginDestination({ ref: params.ref, account: params.accountParam, pool: params.pool });
  if (dest.kind === 'pool_unavailable') return text(POOL_UNAVAILABLE_TEXT, 503);
  if (dest.kind === 'unconfigured') return html(loginUnconfiguredPage(), 503);

  // xh: は X Harness の使い捨てのトークン。liff.line.me の URL と QR に載せない（state にだけ入れる）
  const externalRef = isXHarnessRef(params.ref) ? '' : params.ref;
  const liffId = liffIdFromUrl(dest.liffUrl);
  const qrParams = new URLSearchParams();
  if (liffId) qrParams.set('liffId', liffId);
  const pairs: Array<[string, string]> = [
    ['ref', externalRef],
    ['form', params.form],
    ['gate', params.gate],
    ['xh', params.xh],
    ['uid', params.uid],
    ['account', params.accountParam],
    ['ig', params.ig],
    ['iga', params.iga],
    ['igan', params.igan],
    ...AD_KEYS.map((k): [string, string] => [k, params[k]]),
    ['utm_source', params.utmSource],
    ['utm_medium', params.utmMedium],
    ['utm_campaign', params.utmCampaign],
  ];
  for (const [k, v] of pairs) if (v) qrParams.set(k, v);
  const qrUrl = qrParams.size ? `${dest.liffUrl}?${qrParams.toString()}` : dest.liffUrl;

  if (detectDevice(input.userAgent).isMobile) {
    // uid・redirect・xh: は callback でしか扱えないので、account の付いたリンクは LINE ログインへ
    if (params.accountParam && (params.uid || params.redirect || isXHarnessRef(params.ref))) {
      return redirectTo(await buildAuthorizeUrl(input.url.origin, dest.channelId, toState(params, params.accountParam || dest.poolAccount)));
    }
    if (externalRef) {
      const passthrough = new URLSearchParams();
      for (const [key, value] of input.url.searchParams) if (key !== 'ref') passthrough.set(key, value);
      const qs = passthrough.toString();
      return redirectTo(`/r/${encodeURIComponent(externalRef)}${qs ? `?${qs}` : ''}`);
    }
    return redirectTo(qrUrl);
  }
  return html(qrPage(qrUrl));
}

/** `GET /auth/oauth`。端末を見ずに LINE ログインへ（`/r/` の案内の「このまま LINE を開く」から使う） */
export async function startOAuth(input: { url: URL }): Promise<PageOutcome> {
  const q = createLiffQueryReader((key) => input.url.searchParams.get(key) ?? undefined);
  const params = readStateInput(q);
  const dest = await resolveOAuthDestination({ account: params.accountParam, pool: params.pool });
  if (dest.kind === 'pool_unavailable') return text(POOL_UNAVAILABLE_TEXT, 503);
  if (dest.kind === 'unconfigured') return html(loginUnconfiguredPage(), 503);
  return redirectTo(await buildAuthorizeUrl(input.url.origin, dest.channelId, toState(params, params.accountParam || dest.poolAccount)));
}

// ─── callback ─────────────────────────────────────────────────────────────

/** users を決める: 既にある user_id → state の uid（users に有るときだけ）→ メール → 新規 */
async function ensureUserLink(friend: FriendRow, uid: string, email: string | undefined, displayName: string): Promise<void> {
  if (friend.userId) return;
  let userId: string | null = null;
  if (uid && (await userExists(uid))) userId = uid;
  else if (uid) console.warn('[auth/callback] state uid does not exist in users; ignored');
  if (!userId && email) userId = await getUserIdByEmail(email);
  userId ??= await createUser({ email: email ?? null, displayName });
  await linkFriendToUser(friend.id, userId);
}

/**
 * フォームの LIFF の URL。友だちのアカウントの LIFF、無ければ env の LIFF_URL の ID、それも無ければ Worker 自身。
 * xh: の ref は外す。
 */
export async function buildFormLiffUrl(input: { friend: FriendRow; formId: string; ref: string; gate: string; xh: string; origin: string }): Promise<string> {
  const query = new URLSearchParams({ page: 'form', id: input.formId });
  if (input.ref && !isXHarnessRef(input.ref)) query.set('ref', input.ref);
  if (input.gate) query.set('gate', input.gate);
  if (input.xh) query.set('xh', input.xh);
  const account = input.friend.lineAccountId ? await getLineAccount(input.friend.lineAccountId) : null;
  const liffId = account?.liffId || liffIdFromUrl(env.LIFF_URL);
  return liffId ? `https://liff.line.me/${liffId}?${query.toString()}` : `${input.origin}?${query.toString()}`;
}

/**
 * フォームの案内を push する。ref が計測リンクなら、最初の計測リンクに結び（後から変えさせない）、
 * その intro のテンプレートで文面を作る。sendAndLog を通して messages_log に残す。
 */
export async function pushFormLink(input: { friend: FriendRow; lineUserId: string; formUrl: string; ref: string }): Promise<void> {
  let template = null;
  if (input.ref) {
    const link = await getTrackedLinkById(input.ref);
    if (link) {
      try {
        await setFriendFirstTrackedLinkIfNull(input.friend.id, link.id);
      } catch (error) {
        console.error('setFriendFirstTrackedLinkIfNull failed (non-blocking):', error);
      }
      if (link.introTemplateId) template = await getMessageTemplateById(link.introTemplateId);
    }
  }
  const sender = await resolveSenderForFriend(input.friend);
  await sendAndLog(
    sender.client,
    { type: 'push', to: { friendId: input.friend.id, lineUserId: input.lineUserId }, messages: [buildIntroMessage(template, input.formUrl)] },
    { source: 'form_link', deliveryType: 'push', lineAccountId: sender.lineAccountId },
  );
}

/** friend_add のシナリオに登録し、step 1 をすぐ送る。登録したことがあるシナリオ（completed を含む）には登録しない */
async function enrollFriendAddScenarios(friendId: string, lineUserId: string, state: OAuthState): Promise<void> {
  const route = state.ref && !isXHarnessRef(state.ref) ? await getActiveEntryRouteByRefCode(state.ref) : null;
  if (route && route.runAccountFriendAddScenarios === 0) return;
  const matchedAccountId = state.account ? ((await getLineAccountByChannelId(state.account))?.id ?? null) : null;
  for (const scenario of await listFriendAddScenarios(matchedAccountId)) {
    try {
      if (await hasEnrollment(friendId, scenario.id)) continue;
      const enrollment = await enrollFriendInScenario(friendId, scenario.id);
      if (!enrollment) continue;
      await pushImmediateFirstStep(
        friendId,
        scenario.id,
        { workerUrl: workerUrl(), accountChannelId: state.account || null },
        { enrollment, targetLineUserId: lineUserId },
      );
    } catch (error) {
      console.error(`OAuth friend_add enrollment failed scenario=${scenario.id}:`, error);
    }
  }
}

/** 完了後に開く bot: state の account → 使った LINE ログインのチャネル → 有効なアカウントの先頭 */
async function botChatUrl(account: string, loginChannelId: string): Promise<string | null> {
  let row = account ? await getLineAccountByChannelId(account) : null;
  if (!row) [row] = await db.select().from(lineAccounts).where(eq(lineAccounts.loginChannelId, loginChannelId)).limit(1);
  if (!row) [row] = await db.select().from(lineAccounts).where(eq(lineAccounts.isActive, 1)).limit(1);
  if (!row?.channelAccessToken) return null;
  try {
    const bot = await new LineClient(row.channelAccessToken).getBotInfo();
    return bot.basicId ? `https://line.me/R/ti/p/${bot.basicId}` : null;
  } catch {
    return null;
  }
}

/**
 * 拒む方式（denylist）: javascript:・data:・vbscript:・file:、`//`、制御文字、
 * 絶対 URL でもルート相対でもないもの。http(s) と line:// などの外部の URL は通す（LP へ戻す機能のため）
 */
export function safeRedirectTarget(raw: string | null | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return null;
  }
  if (/^[/\\][/\\]/.test(value)) return null;
  if (value.startsWith('/')) return value;
  try {
    return ['javascript:', 'data:', 'vbscript:', 'file:'].includes(new URL(value).protocol.toLowerCase()) ? null : value;
  } catch {
    return null;
  }
}

export interface CallbackInput {
  url: URL;
  userAgent: string | undefined;
  ip: string | null;
  defer: Defer;
}

/** `GET /auth/callback`。失敗の画面も 200 */
export async function handleAuthCallback(input: CallbackInput): Promise<PageOutcome> {
  const q = (key: string) => input.url.searchParams.get(key) ?? '';
  const rawState = q('state');
  const decoded = await decodeOAuthState(rawState);
  if (rawState && !decoded) console.warn('[auth/callback] state signature invalid or expired; continuing without state');
  const state = decoded ?? emptyOAuthState();

  const code = q('code');
  const error = q('error');
  if (error || !code) return html(errorPage(error || 'Authorization failed'));

  try {
    let loginChannelId = env.LINE_LOGIN_CHANNEL_ID;
    let loginChannelSecret = env.LINE_LOGIN_CHANNEL_SECRET;
    if (state.account) {
      const account = await getLineAccountByChannelId(state.account);
      if (account?.loginChannelId && account.loginChannelSecret) {
        loginChannelId = account.loginChannelId;
        loginChannelSecret = account.loginChannelSecret;
      }
    }
    if (!loginChannelId || !loginChannelSecret) return html(loginUnconfiguredPage(), 503);

    const tokens = await exchangeLoginCode({
      code,
      redirectUri: `${input.url.origin}/auth/callback`,
      channelId: loginChannelId,
      channelSecret: loginChannelSecret,
    });
    if (!tokens) return html(errorPage('Token exchange failed'));
    const verified = await verifyIdToken(tokens.id_token, loginChannelId);
    if (!verified) return html(errorPage('ID token verification failed'));
    const profile = await getLoginProfile(tokens.access_token);
    const displayName = profile?.displayName ?? verified.name ?? 'Unknown';
    const pictureUrl = profile?.pictureUrl ?? null;
    const lineUserId = verified.sub;

    // 新しい友だちかは、行を作る前に見る（アフィリエイターへの通知を1回にするため）
    const isNewFriend = !(await getFriendByLineUserId(lineUserId));
    let { friend } = await recordFollow({ lineUserId, displayName, pictureUrl, statusMessage: null });

    await linkInstagram(friend.id, state, input.defer);
    await ensureUserLink(friend, state.uid, verified.email, displayName);

    if (state.ref && !isXHarnessRef(state.ref)) {
      await setFriendRefCodeIfNull(friend.id, state.ref);
      const route = await getActiveEntryRouteByRefCode(state.ref);
      await recordRefTracking({
        refCode: state.ref,
        friendId: friend.id,
        entryRouteId: route?.id ?? null,
        fbclid: state.fbclid,
        gclid: state.gclid,
        twclid: state.twclid,
        ttclid: state.ttclid,
        utmSource: state.utmSource,
        utmMedium: state.utmMedium,
        utmCampaign: state.utmCampaign,
        userAgent: input.userAgent ?? null,
        ipAddress: input.ip,
      });
      await applyRefAttribution(state.ref, friend, lineUserId, { accountChannelId: state.account || null, isNewFriend });
    }

    // 広告 ID と UTM は最後の流入で上書きする（ref が無くても）
    const adMeta: Record<string, string> = {};
    for (const k of AD_KEYS) if (state[k]) adMeta[k] = state[k];
    if (state.utmSource) adMeta.utm_source = state.utmSource;
    if (state.utmMedium) adMeta.utm_medium = state.utmMedium;
    if (state.utmCampaign) adMeta.utm_campaign = state.utmCampaign;
    if (Object.keys(adMeta).length > 0) await mergeFriendMetadata(friend.id, adMeta);

    await applyXHarnessRef(friend.id, state.ref);
    await enrollFriendAddScenarios(friend.id, lineUserId, state);

    // redirect があればここで終わる（フォームの案内は送らない）
    const safe = safeRedirectTarget(state.redirect);
    if (safe) return redirectTo(safe);

    friend = (await getFriendById(friend.id)) ?? friend;
    if (state.form && friend.lineUserId) {
      try {
        const formUrl = await buildFormLiffUrl({ friend, formId: state.form, ref: state.ref, gate: state.gate, xh: state.xh, origin: input.url.origin });
        await pushFormLink({ friend, lineUserId: friend.lineUserId, formUrl, ref: state.ref });
      } catch (error) {
        console.error('Form link push error (non-blocking):', error);
      }
    }

    const chat = await botChatUrl(state.account, loginChannelId);
    if (chat) return redirectTo(chat);
    return html(completionPage(displayName, pictureUrl, state.ref));
  } catch (error) {
    console.error('Auth callback error:', error);
    return html(errorPage('Internal error'));
  }
}
