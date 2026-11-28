// LINE のリッチメニュー API をそのまま中継する系統。D1 にメニューを持たない。
// グループの系統（rich_menu_groups）とは別に動くので、こちらで消したり既定にしたりすると、グループの状態とずれる。
import { friends } from '@schema';
import { db, eq } from 'void/db';
import { env } from 'void/env';
import { ApiError } from '../http';
import { LineClient, LineApiError, clientForAccount, getLineAccount, resolveDefaultLineAccount, type RichMenuObject } from '../line';

/** 有効なアカウントがちょうど1つならそのトークン、そうでなければ env のトークン */
async function defaultClient(): Promise<LineClient> {
  const account = await resolveDefaultLineAccount();
  return new LineClient(account?.channelAccessToken || env.LINE_CHANNEL_ACCESS_TOKEN);
}

/**
 * `?accountId=` のアカウントがあればそのトークン。無いか見つからなければ既定（見つからないときも黙って既定に落ちる）。
 */
export async function clientForQuery(accountId: string | undefined): Promise<LineClient> {
  if (accountId) {
    const account = await getLineAccount(accountId);
    if (account) return clientForAccount(account);
  }
  return defaultClient();
}

/** 友だちのアカウントのトークン。アカウントが無ければ既定 */
async function clientForFriend(friendId: string): Promise<{ client: LineClient; lineUserId: string }> {
  const [friend] = await db
    .select({ lineUserId: friends.lineUserId, lineAccountId: friends.lineAccountId })
    .from(friends)
    .where(eq(friends.id, friendId))
    .limit(1);
  if (!friend) throw new ApiError(404, 'Friend not found');
  const account = friend.lineAccountId ? await getLineAccount(friend.lineAccountId) : null;
  return { client: account ? clientForAccount(account) : await defaultClient(), lineUserId: friend.lineUserId };
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** 処理の失敗を、500 `<label>: <例外の文>` にする。ApiError はそのまま通す */
export async function asRichMenuFailure<T>(label: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.error(`[rich-menus] ${label}:`, errorText(err));
    throw new ApiError(500, `${label}: ${errorText(err)}`);
  }
}

export async function listLineRichMenus(accountId: string | undefined) {
  const client = await clientForQuery(accountId);
  return (await client.getRichMenuList()).richmenus ?? [];
}

/** 本文は LINE の RichMenuObject として、検査せずに渡す（LINE が検査する） */
export async function createLineRichMenu(accountId: string | undefined, body: unknown) {
  const client = await clientForQuery(accountId);
  return client.createRichMenu(body as RichMenuObject);
}

export async function deleteLineRichMenu(accountId: string | undefined, richMenuId: string): Promise<void> {
  await (await clientForQuery(accountId)).deleteRichMenu(richMenuId);
}

export async function setLineDefaultRichMenu(accountId: string | undefined, richMenuId: string): Promise<void> {
  await (await clientForQuery(accountId)).setDefaultRichMenu(richMenuId);
}

/**
 * メニューに画像を上げる。JSON なら `image` か `imageData`（base64、`data:image/...;base64,` の前置きは外す）と
 * `contentType`（`image/jpeg` のときだけ JPEG）。`image/` を含む Content-Type なら本文がそのまま画像。
 */
export async function uploadLineRichMenuImage(
  accountId: string | undefined,
  richMenuId: string,
  contentType: string,
  request: { json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer> },
): Promise<void> {
  let bytes: Uint8Array;
  let type: 'image/png' | 'image/jpeg' = 'image/png';
  if (contentType.includes('application/json')) {
    const body = ((await request.json()) ?? {}) as { image?: unknown; imageData?: unknown; contentType?: unknown };
    const base64 = body.image ?? body.imageData;
    if (typeof base64 !== 'string' || base64 === '') throw new ApiError(400, 'image (base64) is required');
    const binary = atob(base64.replace(/^data:image\/\w+;base64,/, ''));
    bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    if (body.contentType === 'image/jpeg') type = 'image/jpeg';
  } else if (contentType.includes('image/')) {
    bytes = new Uint8Array(await request.arrayBuffer());
    if (contentType.includes('jpeg') || contentType.includes('jpg')) type = 'image/jpeg';
  } else {
    throw new ApiError(400, 'Content-Type must be application/json (with base64) or image/png or image/jpeg');
  }
  await (await clientForQuery(accountId)).uploadRichMenuImage(richMenuId, bytes, type);
}

export async function linkFriendRichMenu(friendId: string, richMenuId: unknown): Promise<void> {
  if (typeof richMenuId !== 'string' || richMenuId === '') throw new ApiError(400, 'richMenuId is required');
  const { client, lineUserId } = await clientForFriend(friendId);
  await client.linkRichMenuToUser(lineUserId, richMenuId);
}

export async function unlinkFriendRichMenu(friendId: string): Promise<void> {
  const { client, lineUserId } = await clientForFriend(friendId);
  await client.unlinkRichMenuFromUser(lineUserId);
}

/**
 * 友だちに今出ているメニュー。個別のメニューが無ければ全体の既定。名前は LINE の一覧から引く（失敗しても id は返す）。
 * 個別の取得の 404 だけを「個別なし」にする。ほかの失敗（トークン切れなど）は 500 にして、既定を誤って見せない。
 */
export async function getFriendRichMenu(friendId: string) {
  const { client, lineUserId } = await clientForFriend(friendId);
  let id: string | null = null;
  try {
    id = (await client.getRichMenuIdOfUser(lineUserId)).richMenuId;
  } catch (err) {
    if (!(err instanceof LineApiError && err.status === 404)) throw err;
  }
  let isDefault = false;
  if (!id) {
    id = await client.getDefaultRichMenuId();
    isDefault = !!id;
  }
  let name: string | null = null;
  if (id) {
    try {
      name = (await client.getRichMenuList()).richmenus?.find((m) => m.richMenuId === id)?.name ?? null;
    } catch {
      // 名前は出せないが id は返す
    }
  }
  return { id, name, isDefault };
}
