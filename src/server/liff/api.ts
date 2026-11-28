// LIFF から呼ぶ公開の API（`/api/liff/config`、`/profile`、`/link`、`/send-form-link`）。
// 予約・イベント・ウェビナーの LIFF は別の領域。
import { lineAccounts } from '@schema';
import { and, db, eq } from 'void/db';
import { env } from 'void/env';
import { getActiveEntryRouteByRefCode } from '../acquisition';
import { getFriendByLineUserId, getFriendByLineUserIdForAccount, serializeFriend } from '../friends';
import { ApiError } from '../http';
import { LineClient } from '../line';
import {
  applyRefAttribution,
  applyXHarnessRef,
  isXHarnessRef,
  linkInstagram,
  recordRefTracking,
  setFriendRefCodeIfNull,
  type Defer,
} from './attribution';
import { verifyCallerLineUserId, verifyLiffIdToken } from './auth';
import { verifyCrossAccountToken } from './cross-account-token';
import { buildFormLiffUrl, pushFormLink } from './login';
import { createUser, getUserIdByEmail, linkFriendToUser, userExists } from './users';

/** `GET /api/liff/config`。liffId のアカウント（有効なもの）の bot の basicId と名前。無ければ env のトークンで `Default` */
export async function getLiffConfig(liffId: string): Promise<{ botBasicId: string; accountName: string; accountId: string }> {
  const [account] = await db
    .select({ id: lineAccounts.id, name: lineAccounts.name, token: lineAccounts.channelAccessToken })
    .from(lineAccounts)
    .where(and(eq(lineAccounts.liffId, liffId), eq(lineAccounts.isActive, 1)))
    .limit(1);
  let botBasicId = '';
  try {
    botBasicId = (await new LineClient(account?.token || env.LINE_CHANNEL_ACCESS_TOKEN).getBotInfo()).basicId ?? '';
  } catch {
    // 取れなくても止めない
  }
  return { botBasicId, accountName: account?.name || 'Default', accountId: account?.id || 'default' };
}

/** `POST /api/liff/profile`。Bearer の ID トークンの持ち主。友だちは line_user_id だけで引く */
export async function getLiffProfile(authorization: string | undefined): Promise<{ id: string; displayName: string | null; isFollowing: boolean; userId: string | null }> {
  const lineUserId = await verifyCallerLineUserId(authorization);
  if (!lineUserId) throw new ApiError(401, 'Unauthorized');
  const friend = await getFriendByLineUserId(lineUserId);
  if (!friend) throw new ApiError(404, 'Friend not found');
  const s = serializeFriend(friend);
  return { id: s.id, displayName: s.displayName, isFollowing: s.isFollowing, userId: friend.userId ?? null };
}

export interface LiffLinkBody {
  idToken: string;
  displayName?: string | null;
  ref?: string | null;
  existingUuid?: string | null;
  crossAccountToken?: string | null;
  ig?: string | null;
  iga?: string | null;
  igan?: string | null;
}

/**
 * `POST /api/liff/link`。既にいる友だちを users に結び付け、ref・IG・X Harness の付帯処理をする。
 * - ID トークンが通ったチャネルのアカウントの行を引く。無ければ line_user_id だけで
 * - crossAccountToken は、宛先がこの LIFF のアカウントで users に有るときだけ、既にある user_id も結び直す
 * - existingUuid は使わない
 */
export async function linkLiffFriend(body: LiffLinkBody, defer: Defer): Promise<{ userId: string; alreadyLinked: boolean }> {
  const caller = await verifyLiffIdToken(body.idToken);
  if (!caller) throw new ApiError(401, 'Invalid ID token');
  const friend = await getFriendByLineUserIdForAccount(caller.lineUserId, caller.account?.id ?? null);
  if (!friend) throw new ApiError(404, 'Friend not found');

  let linkedUserId = friend.userId ?? null;
  if (body.crossAccountToken) {
    const cross = await verifyCrossAccountToken(body.crossAccountToken);
    if (!cross || !caller.account || cross.targetAccountId !== caller.account.id) throw new ApiError(400, 'Invalid cross-account token');
    if (!(await userExists(cross.userId))) throw new ApiError(400, 'Cross-account user not found');
    await linkFriendToUser(friend.id, cross.userId);
    linkedUserId = cross.userId;
  }

  await linkInstagram(friend.id, { ig: body.ig ?? '', iga: body.iga ?? '', igan: body.igan ?? '' }, defer);

  const alreadyLinked = !!linkedUserId;
  if (!linkedUserId) {
    const email = caller.verified.email ?? null;
    linkedUserId = (email ? await getUserIdByEmail(email) : null) ?? (await createUser({ email, displayName: body.displayName || caller.verified.name || null }));
    await linkFriendToUser(friend.id, linkedUserId);
  }

  const ref = body.ref ?? '';
  if (ref && !isXHarnessRef(ref)) {
    await setFriendRefCodeIfNull(friend.id, ref);
    try {
      const route = await getActiveEntryRouteByRefCode(ref);
      await recordRefTracking({ refCode: ref, friendId: friend.id, entryRouteId: route?.id ?? null });
    } catch (error) {
      console.error('[liff/link] ref tracking failed', error);
    }
    // isNewFriend を渡さないので、アフィリエイターへの通知は出ない（友だち追加は callback か follow で起きる）
    await applyRefAttribution(ref, friend, caller.lineUserId, { accountChannelId: caller.account?.channelId ?? null });
  }
  await applyXHarnessRef(friend.id, ref);
  return { userId: linkedUserId, alreadyLinked };
}

export interface SendFormLinkBody {
  lineUserId?: string;
  formId?: string;
  idToken?: string;
  ref?: string;
  gate?: string;
  xh?: string;
  ig?: string;
  iga?: string;
  igan?: string;
}

/**
 * `POST /api/liff/send-form-link`。ID トークンの sub と lineUserId が同じときだけ、フォームの案内を push する
 * （最初の計測リンクを結ぶので、他人の lineUserId で呼ばせない）。
 */
export async function sendLiffFormLink(body: SendFormLinkBody, origin: string, defer: Defer): Promise<void> {
  if (!body.lineUserId || !body.formId) throw new ApiError(400, 'lineUserId and formId required');
  if (!body.idToken) throw new ApiError(401, 'idToken required');
  const caller = await verifyLiffIdToken(body.idToken);
  if (!caller) throw new ApiError(401, 'Invalid idToken');
  if (caller.lineUserId !== body.lineUserId) throw new ApiError(403, 'Token mismatch');
  const friend = await getFriendByLineUserId(body.lineUserId);
  if (!friend) throw new ApiError(404, 'Friend not found');

  await linkInstagram(friend.id, body, defer);
  const ref = body.ref ?? '';
  const formUrl = await buildFormLiffUrl({ friend, formId: body.formId, ref, gate: body.gate ?? '', xh: body.xh ?? '', origin });
  await pushFormLink({ friend, lineUserId: body.lineUserId, formUrl, ref });
}
