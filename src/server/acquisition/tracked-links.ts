// クリック計測リンク。
//
// `/t/:linkId` の友だちの特定は署名付きの `f`＋`fs`（verifyTrackedLinkFriend）と、検証済みの ID トークン `lt` だけで行う。署名の無い `?f=` と `?lu=` は
// クリックの記録（friend_id は NULL）と転送だけで、タグ・シナリオ・マイルを起こさない。
import { friends, linkClicks, lineAccounts, scenarios, trackedLinks } from '@schema';
import { desc, db, eq, sql } from 'void/db';
import { env } from 'void/env';
import { getFriendById, getFriendByLineUserId } from '../friends';
import { verifyLiffIdToken } from '../liff/auth';
import { ApiError } from '../http';
import { generateShortCode, isAppLinkDomain, resolveTrackedLinkBaseUrl, verifyTrackedLinkFriend } from '../messages';
import { awardActivityMileage } from '../mileage';
import { enrollFriendInScenario } from '../scenarios';
import { attachTagAndFireSideEffects } from '../tags';
import { jstNow } from '../time';
import { buildOgHtml, isLinkPreviewBot, resolveOg } from './og';

export type TrackedLinkRow = typeof trackedLinks.$inferSelect;
type LineAccountRow = typeof lineAccounts.$inferSelect;

export const TRACKED_LINK_NOT_FOUND = 'Tracked link not found';

export function isHttpDestination(value: unknown): value is string {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/** 一覧と1件の形。trackingUrl は短いコードを優先する */
export function serializeTrackedLink(row: TrackedLinkRow, baseUrl: string) {
  return {
    id: row.id,
    name: row.name,
    originalUrl: row.originalUrl,
    trackingUrl: `${baseUrl}/t/${row.shortCode ?? row.id}`,
    shortCode: row.shortCode,
    tagId: row.tagId,
    scenarioId: row.scenarioId,
    introTemplateId: row.introTemplateId,
    rewardTemplateId: row.rewardTemplateId,
    lineAccountId: row.lineAccountId,
    isActive: Boolean(row.isActive),
    clickCount: row.clickCount,
    ogTitle: row.ogTitle,
    ogDescription: row.ogDescription,
    ogImageUrl: row.ogImageUrl,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** 管理 API の trackingUrl の土台。`tracked_link_base_url`（global）があればそれ、無ければリクエストの origin */
export function trackedLinkApiBase(requestUrl: string): Promise<string> {
  return resolveTrackedLinkBaseUrl(new URL(requestUrl).origin);
}

export async function listTrackedLinks(): Promise<TrackedLinkRow[]> {
  return db.select().from(trackedLinks).orderBy(desc(trackedLinks.createdAt));
}

export async function getTrackedLinkById(id: string): Promise<TrackedLinkRow | null> {
  const [row] = await db.select().from(trackedLinks).where(eq(trackedLinks.id, id)).limit(1);
  return row ?? null;
}

async function getTrackedLinkByShortCode(code: string): Promise<TrackedLinkRow | null> {
  const [row] = await db.select().from(trackedLinks).where(eq(trackedLinks.shortCode, code)).limit(1);
  return row ?? null;
}

/** UUID（36 文字で `-` を含む）か短いコードで引く。外れたらもう一方でも引く */
export async function getTrackedLinkByIdOrShortCode(idOrCode: string): Promise<TrackedLinkRow | null> {
  const looksLikeUuid = idOrCode.length === 36 && idOrCode.includes('-');
  const first = looksLikeUuid ? await getTrackedLinkById(idOrCode) : await getTrackedLinkByShortCode(idOrCode);
  if (first) return first;
  return looksLikeUuid ? getTrackedLinkByShortCode(idOrCode) : getTrackedLinkById(idOrCode);
}

export interface LinkClickView {
  id: string;
  friendId: string | null;
  friendDisplayName: string | null;
  clickedAt: string;
}

/** クリックの履歴。新しい順、件数の上限なし */
export async function listLinkClicks(trackedLinkId: string): Promise<LinkClickView[]> {
  return db
    .select({ id: linkClicks.id, friendId: linkClicks.friendId, friendDisplayName: friends.displayName, clickedAt: linkClicks.clickedAt })
    .from(linkClicks)
    .leftJoin(friends, eq(friends.id, linkClicks.friendId))
    .where(eq(linkClicks.trackedLinkId, trackedLinkId))
    .orderBy(desc(linkClicks.clickedAt));
}

export interface TrackedLinkFields {
  tagId?: string | null;
  scenarioId?: string | null;
  introTemplateId?: string | null;
  rewardTemplateId?: string | null;
  lineAccountId?: string | null;
  ogTitle?: string | null;
  ogDescription?: string | null;
  ogImageUrl?: string | null;
}

export interface CreateTrackedLinkInput extends TrackedLinkFields {
  name: string;
  originalUrl: string;
}

function isUniqueError(error: unknown, column: string): boolean {
  const message = error instanceof Error ? `${error.message} ${String((error as { cause?: unknown }).cause ?? '')}` : String(error);
  return new RegExp(`UNIQUE.*${column}`, 'i').test(message);
}

/** 手で作る計測リンク。dedup_key は持たない（自動のリンクと混ぜない）。短いコードの衝突は 3 回まで作り直す */
export async function createTrackedLink(input: CreateTrackedLinkInput): Promise<TrackedLinkRow> {
  const now = jstNow();
  const id = crypto.randomUUID();
  for (let attempt = 1; ; attempt++) {
    try {
      const [row] = await db
        .insert(trackedLinks)
        .values({
          id,
          name: input.name,
          originalUrl: input.originalUrl,
          tagId: input.tagId ?? null,
          scenarioId: input.scenarioId ?? null,
          introTemplateId: input.introTemplateId ?? null,
          rewardTemplateId: input.rewardTemplateId ?? null,
          lineAccountId: input.lineAccountId ?? null,
          shortCode: generateShortCode(),
          dedupKey: null,
          isActive: 1,
          clickCount: 0,
          ogTitle: input.ogTitle ?? null,
          ogDescription: input.ogDescription ?? null,
          ogImageUrl: input.ogImageUrl ?? null,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      return row!;
    } catch (error) {
      if (attempt < 3 && isUniqueError(error, 'short_code')) continue;
      throw error;
    }
  }
}

export interface UpdateTrackedLinkInput extends TrackedLinkFields {
  name?: string;
  isActive?: boolean;
}

/** 変えられる欄だけを更新する。originalUrl は変えない。無ければ null */
export async function updateTrackedLink(id: string, input: UpdateTrackedLinkInput): Promise<TrackedLinkRow | null> {
  const existing = await getTrackedLinkById(id);
  if (!existing) return null;
  const set: Partial<typeof trackedLinks.$inferInsert> = { updatedAt: jstNow() };
  if (input.name !== undefined) set.name = input.name;
  for (const key of ['tagId', 'scenarioId', 'introTemplateId', 'rewardTemplateId', 'lineAccountId', 'ogTitle', 'ogDescription', 'ogImageUrl'] as const) {
    if (input[key] !== undefined) set[key] = input[key];
  }
  if (input.isActive !== undefined) set.isActive = input.isActive ? 1 : 0;
  await db.update(trackedLinks).set(set).where(eq(trackedLinks.id, id));
  return getTrackedLinkById(id);
}

export async function deleteTrackedLink(id: string): Promise<void> {
  if (!(await getTrackedLinkById(id))) throw new ApiError(404, TRACKED_LINK_NOT_FOUND);
  await db.delete(trackedLinks).where(eq(trackedLinks.id, id));
}

// ─── /t/:linkId ──────────────────────────────────────────────────────────────

/** リンクのアカウント。line_account_id、無ければシナリオのアカウント。どちらも無ければ null */
export async function resolveLinkAccount(link: TrackedLinkRow): Promise<LineAccountRow | null> {
  let accountId = link.lineAccountId;
  if (!accountId && link.scenarioId) {
    const [row] = await db.select({ lineAccountId: scenarios.lineAccountId }).from(scenarios).where(eq(scenarios.id, link.scenarioId)).limit(1);
    accountId = row?.lineAccountId ?? null;
  }
  if (!accountId) return null;
  const [account] = await db.select().from(lineAccounts).where(eq(lineAccounts.id, accountId)).limit(1);
  return account ?? null;
}

/** クリックを記録し、click_count を足す */
export async function recordLinkClick(trackedLinkId: string, friendId: string | null): Promise<{ id: string; clickedAt: string }> {
  const id = crypto.randomUUID();
  const now = jstNow();
  await db.insert(linkClicks).values({ id, trackedLinkId, friendId, clickedAt: now });
  await db
    .update(trackedLinks)
    .set({ clickCount: sql`${trackedLinks.clickCount} + 1`, updatedAt: now })
    .where(eq(trackedLinks.id, trackedLinkId));
  return { id, clickedAt: now };
}

/**
 * クリックの記録と、友だちが分かったときの自動の処理（マイル `link_clicked`、タグ、シナリオ）。
 * friendId は署名を確かめた値だけを渡す。失敗はログだけ残す（転送を止めない）。
 */
export async function processLinkClick(link: TrackedLinkRow, friendId: string | null): Promise<void> {
  try {
    const click = await recordLinkClick(link.id, friendId);
    if (!friendId) return;
    await awardActivityMileage({
      eventType: 'link_clicked',
      source: 'tracked_link',
      sourceEventId: click.id,
      friendId,
      subjectKey: link.id,
      metadata: { trackedLinkId: link.id, linkName: link.name },
      occurredAt: click.clickedAt,
    });
    const actions: Promise<unknown>[] = [];
    // 新しく付いたときだけ tag_added のシナリオと tag_change を起こす。再クリックでは何もしない
    if (link.tagId) actions.push(attachTagAndFireSideEffects(friendId, link.tagId, { push: { workerUrl: env.WORKER_URL?.trim() || undefined } }));
    if (link.scenarioId) actions.push(enrollFriendInScenario(friendId, link.scenarioId));
    const results = await Promise.allSettled(actions);
    for (const r of results) if (r.status === 'rejected') console.error(`/t/${link.id} action failed:`, r.reason);
  } catch (error) {
    console.error(`/t/${link.id} async tracking error:`, error);
  }
}

/**
 * クリックの持ち主。次のどちらかが通ったときだけ友だちを特定する。
 * - `f`＋`fs`: この Worker が署名した値が合い、友だちが居る
 * - `lt`: LIFF の ID トークンを LINE の verify API が受け付け、その userId の友だちが居る
 * `lu`（名乗っただけの userId）は信じない。どちらも通らなければ null（記録と転送だけ）
 */
export async function identifyClickFriend(
  linkCode: string,
  f: string | undefined,
  fs: string | undefined,
  lt?: string,
): Promise<string | null> {
  if (f && fs && (await verifyTrackedLinkFriend(linkCode, f, fs))) {
    const friend = await getFriendById(f);
    if (friend) return friend.id;
  }
  if (lt) {
    const caller = await verifyLiffIdToken(lt);
    if (caller) return (await getFriendByLineUserId(caller.lineUserId))?.id ?? null;
  }
  return null;
}

const ANDROID_PACKAGES: Record<string, string> = {
  'x.com': 'com.twitter.android',
  'twitter.com': 'com.twitter.android',
  'instagram.com': 'com.instagram.android',
  'youtube.com': 'com.google.android.youtube',
  'youtu.be': 'com.google.android.youtube',
  'tiktok.com': 'com.zhiliaoapp.musically',
  'facebook.com': 'com.facebook.katana',
  'github.com': 'com.github.android',
};

function androidPackage(url: string): string | null {
  try {
    return ANDROID_PACKAGES[new URL(url).hostname.replace(/^www\./, '')] ?? null;
  } catch {
    return null;
  }
}

/** `<script>` の中に入れる JS の文字列。`</script>` で閉じられないよう `<` も逃がす */
function inlineScriptString(value: string): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** アプリのドメイン宛て。JS で移動して Universal Link を効かせる（Android は intent:// で各アプリへ） */
export function buildAppRedirectHtml(destination: string): string {
  const pkg = androidPackage(destination);
  const intent = pkg
    ? `intent://${destination.replace(/^https?:\/\//i, '')}#Intent;scheme=https;package=${pkg};S.browser_fallback_url=${encodeURIComponent(destination)};end`
    : '';
  const dest = inlineScriptString(destination);
  const intentJs = inlineScriptString(intent);
  return `<!DOCTYPE html>
<html><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Redirecting...</title>
<style>body{display:flex;align-items:center;justify-content:center;height:100vh;margin:0;font-family:system-ui;color:#64748b;background:#f8fafc}p{font-size:14px}</style>
</head><body>
<p>Opening app...</p>
<script>
(function(){
  var isAndroid = /Android/i.test(navigator.userAgent);
  if(isAndroid && ${intentJs}){ window.location.href=${intentJs}; } else { window.location.href=${dest}; }
})();
</script>
<noscript><meta http-equiv="refresh" content="0;url=${escapeAttribute(destination)}"></noscript>
</body></html>`;
}

export type TrackedLinkOutcome =
  | { kind: 'not_found' }
  | { kind: 'invalid_destination' }
  | { kind: 'og'; html: string }
  | { kind: 'redirect'; location: string }
  | { kind: 'app_redirect'; html: string; link: TrackedLinkRow; friendId: string | null }
  | { kind: 'destination'; location: string; link: TrackedLinkRow; friendId: string | null };

export interface TrackedLinkRequest {
  linkId: string;
  requestUrl: string;
  userAgent: string;
  f?: string;
  fs?: string;
  /** LIFF の ID トークン。LINE の verify API が通した userId だけを信じる */
  lt?: string;
  /** 古い LIFF が付けた名乗りだけの userId。読むのは「LIFF を通った」という印としてだけ */
  lu?: string;
}

/**
 * `/t/:linkId` の分岐。クリックの記録は呼び出し側が `destination`・`app_redirect` のときに
 * processLinkClick を waitUntil で走らせる。
 */
export async function resolveTrackedLinkClick(req: TrackedLinkRequest): Promise<TrackedLinkOutcome> {
  const link = await getTrackedLinkByIdOrShortCode(req.linkId);
  if (!link || !link.isActive) return { kind: 'not_found' };
  if (!isHttpDestination(link.originalUrl)) return { kind: 'invalid_destination' };

  const origin = env.WORKER_URL?.trim() || new URL(req.requestUrl).origin;
  const selfUrl = `${origin.replace(/\/$/, '')}/t/${req.linkId}`;

  // リンクプレビューのボットには OGP を返し、クリックは数えない
  if (isLinkPreviewBot(req.userAgent)) {
    const account = await resolveLinkAccount(link);
    return { kind: 'og', html: buildOgHtml(resolveOg({ ...link, description: null, imageUrl: null }, account, selfUrl)) };
  }

  const useAppRedirect = isAppLinkDomain(link.originalUrl);
  // `f`＋`fs` は LIFF を通す前に確かめる。署名が無いか合わない `f` は、LINE の中のブラウザなら
  // 署名の無い URL と同じく LIFF で本人を確かめ直す（API_KEY を作り直す前に配った URL、署名を付ける前に配った URL）
  const signedFriendId = req.f && req.fs ? await identifyClickFriend(req.linkId, req.f, req.fs) : null;
  // LINE の中のブラウザで本人が分からなければ、リンクのアカウントの LIFF を一度通す（LIFF は `lt`＝ID トークンを付けて戻す）。
  // `lu` は名乗りだけなので友だちの特定には使わない（配った古い URL のために、LIFF を通った印としてだけ読む。
  // `lt` が通らなかったときも、LIFF へ戻し続けないよう、あれば転送する）
  if (!useAppRedirect && !signedFriendId && !req.lt && !req.lu && /\bLine\b/i.test(req.userAgent)) {
    const account = await resolveLinkAccount(link);
    const liffBase = account?.liffId ? `https://liff.line.me/${account.liffId}` : env.LIFF_URL || null;
    if (liffBase) return { kind: 'redirect', location: `${liffBase}?redirect=${encodeURIComponent(selfUrl)}` };
  }

  const friendId = signedFriendId ?? (await identifyClickFriend(req.linkId, undefined, undefined, req.lt));
  if (useAppRedirect) return { kind: 'app_redirect', html: buildAppRedirectHtml(link.originalUrl), link, friendId };
  return { kind: 'destination', location: link.originalUrl, link, friendId };
}
