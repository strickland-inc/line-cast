import { friends } from '@schema';
import { db, eq } from 'void/db';
import { env } from 'void/env';
import { ApiError } from '../http';
import { LineClient, LineApiError, clientForAccount, getLineAccount, resolveDefaultLineAccount, type RichMenuObject } from '../line';

async function defaultClient(): Promise<LineClient> {
  const account = await resolveDefaultLineAccount();
  return new LineClient(account?.channelAccessToken || env.LINE_CHANNEL_ACCESS_TOKEN);
}

export async function clientForQuery(accountId: string | undefined): Promise<LineClient> {
  if (accountId) {
    const account = await getLineAccount(accountId);
    if (account) return clientForAccount(account);
  }
  return defaultClient();
}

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
    }
  }
  return { id, name, isDefault };
}
