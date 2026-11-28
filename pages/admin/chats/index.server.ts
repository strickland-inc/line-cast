// /admin/chats（個別チャット）。左が会話の一覧、中央がメッセージと送信欄、右が友だちの詳細。
// query: status（unread・in_progress・resolved）、unanswered=1、friend=<友だちの id>、limit（300 から 1000 まで）、
// beforeAt・beforeId（古い会話を見るときのカーソル）、richMenu=1（LINE からリッチメニューを読む）。
// 一覧に無い友だちへも ?friend= で個別に送れる。新着は routes/admin/chats/updates.ts を数秒ごとに確かめ、
// 変わったら loader を読み直す。役割は全員。
import { HTTPException } from 'hono/http-exception';
import { defineHead, defer, type InferProps } from 'void';
import { defineHandler, ValidationError } from 'void/handler';
import { createStorage } from 'void/storage';
import { env } from 'void/env';
import { readSelectedAccount, refreshAdminShell } from '../../../src/server/admin-shell';
import { requirePageStaff } from '../../../src/server/auth/page';
import { getChatDetail, listChats, sendChatMessage } from '../../../src/server/chats/chats';
import {
  addTagAction,
  removeTagAction,
  requireFriendInSelectedAccount,
  saveNotesAction,
  setStatusAction,
} from '../../../src/server/crm/admin-actions';
import { chatVersions, friendInAccount, friendOtherAccount, loadFriendPanel, loadFriendRichMenu } from '../../../src/server/crm/admin-views';
import { listAdminTags } from '../../../src/server/crm/tag-admin';
import { ApiError } from '../../../src/server/http';
import { LineApiError, LineMonthlyLimitError, LineSenderError } from '../../../src/server/line/errors';
import { uploadImage } from '../../../src/server/platform/images';
import { readChatFilters } from '../../../src/ui/crm/chatsQuery';

export const head = defineHead(() => ({ title: '個別チャット' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  await requirePageStaff(c);
  const filters = readChatFilters(new URL(c.req.url));
  const account = await readSelectedAccount(c);
  if (!account) return { account: null, filters, list: null, hasMore: false, thread: null, versions: null, tags: [], richMenu: null };

  let list: Awaited<ReturnType<typeof listChats>> | null = null;
  let hasMore = false;
  try {
    const rows = await listChats({
      status: filters.unanswered ? undefined : filters.status || undefined,
      lineAccountId: account.id,
      unansweredOnly: filters.unanswered,
      limit: filters.limit + 1,
      beforeAt: filters.beforeAt || undefined,
      beforeId: filters.beforeId || undefined,
    });
    hasMore = !filters.unanswered && rows.length > filters.limit;
    list = hasMore ? rows.slice(0, filters.limit) : rows;
  } catch (error) {
    console.error('[admin-chats] list failed', error);
  }

  let thread: null | {
    detail: Awaited<ReturnType<typeof getChatDetail>>;
    panel: Awaited<ReturnType<typeof loadFriendPanel>>;
  } | { missing: true; otherAccount?: { id: string; name: string } } | { failed: true } = null;
  let friendId: string | null = null;
  if (filters.friend) {
    const friend = await friendInAccount(filters.friend, account.id);
    if (!friend) {
      const otherAccount = await friendOtherAccount(filters.friend, account.id).catch(() => null);
      thread = otherAccount ? { missing: true, otherAccount } : { missing: true };
    } else {
      friendId = friend.id;
      try {
        const [detail, panel] = await Promise.all([getChatDetail(friend.id), loadFriendPanel(friend.id)]);
        thread = { detail, panel };
      } catch (error) {
        console.error('[admin-chats] detail failed', error);
        thread = { failed: true };
      }
    }
  }

  const [tags, versions] = await Promise.all([
    listAdminTags(false).catch(() => []),
    chatVersions(account.id, friendId).catch(() => null),
  ]);

  return {
    account: { id: account.id, name: account.name },
    filters,
    list,
    hasMore,
    thread,
    versions,
    tags: tags.map((t) => ({ id: t.id, name: t.name, color: t.color })),
    richMenu: friendId && filters.richMenu ? defer(() => loadFriendRichMenu(friendId!)) : null,
  };
});

// ─── 送信 ─────────────────────────────────────────────────────────────

/** LINE の画像メッセージの元画像と同じ上限（プレビューにも同じ URL を使うので 1MB） */
const MAX_CHAT_IMAGE_BYTES = 1024 * 1024;
const CHAT_IMAGE_TYPES = ['image/jpeg', 'image/png'];
const MAX_TEXT = 5000;

async function readSendBody(c: Parameters<typeof requirePageStaff>[0]) {
  const type = c.req.header('content-type') ?? '';
  if (type.includes('multipart/form-data') || type.includes('application/x-www-form-urlencoded')) {
    return (await c.req.parseBody()) as Record<string, unknown>;
  }
  return ((await c.req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
}

function sendFailureMessage(error: unknown): string | null {
  if (error instanceof LineMonthlyLimitError) return 'LINE の月間の送信上限に達したため、送れませんでした。';
  if (error instanceof LineSenderError) return `メッセージの送信に失敗しました。${error.message}`;
  if (error instanceof LineApiError) return `メッセージの送信に失敗しました。LINE の応答：${error.status}`;
  if (error instanceof ApiError && error.status < 500) return `メッセージの送信に失敗しました。${error.message}`;
  return null;
}

const send = defineHandler(async (c) => {
  const staff = await requirePageStaff(c);
  const body = await readSendBody(c);
  const friendId = typeof body.friendId === 'string' ? body.friendId : '';
  if (!friendId) throw new HTTPException(400, { message: '送り先の友だちがありません。' });
  const friend = await requireFriendInSelectedAccount(c, friendId);

  const content = typeof body.content === 'string' ? body.content : '';
  const imageUrl = typeof body.imageUrl === 'string' ? body.imageUrl.trim() : '';
  const file = body.image instanceof File && body.image.size > 0 ? body.image : null;
  const errors: Record<string, string> = {};
  if (content.length > MAX_TEXT) errors.content = `メッセージは ${MAX_TEXT.toLocaleString('ja-JP')} 字までです。`;
  if (file && !CHAT_IMAGE_TYPES.includes(file.type)) errors.image = '画像は JPEG か PNG を選んでください。';
  else if (file && file.size > MAX_CHAT_IMAGE_BYTES) errors.image = '画像は 1MB 以下にしてください。';
  if (!file && imageUrl && !/^https:\/\/\S+$/.test(imageUrl)) errors.imageUrl = '画像の URL は https:// で始まる形で入力してください。';
  if (!content.trim() && !file && !imageUrl) errors.content = 'メッセージを入力するか、画像を選んでください。';
  if (Object.keys(errors).length > 0) throw new ValidationError(errors);

  const origin = new URL(c.req.url).origin;
  try {
    // 画像と文字が両方あれば、画像を先に送る
    let url = imageUrl;
    if (file) {
      const baseUrl = env.WORKER_URL || origin;
      const uploaded = await uploadImage(
        createStorage(c.env.IMAGES as R2Bucket),
        { data: new Uint8Array(await file.arrayBuffer()), mimeType: file.type, filename: file.name },
        baseUrl,
      );
      url = uploaded.url;
    }
    if (url) {
      await sendChatMessage(friend.id, { messageType: 'image', content: JSON.stringify({ originalContentUrl: url, previewImageUrl: url }) }, origin);
    }
    if (content.trim()) await sendChatMessage(friend.id, { content }, origin);
  } catch (error) {
    const message = sendFailureMessage(error);
    console.error('[admin-chats] send failed', error);
    throw new HTTPException(message ? 422 : 500, { message: message ?? 'メッセージの送信に失敗しました。' });
  }
  await refreshAdminShell(c, staff);
});

export const actions = {
  send,
  setStatus: setStatusAction,
  saveNotes: saveNotesAction,
  addTag: addTagAction,
  removeTag: removeTagAction,
};
