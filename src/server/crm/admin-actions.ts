// 管理画面のメインの画面が共通で持つ action（タグの付け外し、チャットのメモと状態）。
// ページの `.server.ts` で `export const actions = { addTag: addTagAction, ... }` と並べる。役割は全員。
// 友だちは選択中のアカウントのもの（アカウントの無い古い行を含む）だけを触れる。
import { tags } from '@schema';
import { HTTPException } from 'hono/http-exception';
import { db, eq } from 'void/db';
import { defineHandler } from 'void/handler';
import { z } from 'zod';
import { readSelectedAccountId, refreshAdminShell } from '../admin-shell';
import { requirePageStaff } from '../auth/page';
import { updateChatState } from '../chats/chats';
import { attachTagFromStaff, detachTagFromStaff } from '../tags/attach';
import { friendInAccount } from './admin-views';

const id = (label: string) => z.string({ error: `${label}がありません。` }).trim().min(1, { error: `${label}がありません。` });

const tagBody = z.object({ friendId: id('友だち'), tagId: id('タグ') });

/** 選択中のアカウントの友だちでなければ 404 */
export async function requireFriendInSelectedAccount(c: Parameters<typeof readSelectedAccountId>[0], friendId: string) {
  const friend = await friendInAccount(friendId, await readSelectedAccountId(c));
  if (!friend) throw new HTTPException(404, { message: '友だちが見つかりません。選択中の LINE アカウントの友だちか確かめてください。' });
  return friend;
}

async function requireTag(tagId: string) {
  const [tag] = await db.select({ id: tags.id }).from(tags).where(eq(tags.id, tagId)).limit(1);
  if (!tag) throw new HTTPException(404, { message: 'タグが見つかりません。画面を読み直してください。' });
}

/** タグを付ける（毎回 tag_change を発火する。`POST /api/friends/:id/tags` と同じ） */
export const addTagAction = defineHandler.withValidator({ body: tagBody })(async (c, { body }) => {
  await requirePageStaff(c);
  const friend = await requireFriendInSelectedAccount(c, body.friendId);
  await requireTag(body.tagId);
  await attachTagFromStaff(friend.id, body.tagId);
});

/** タグを外す（`DELETE /api/friends/:id/tags/:tagId` と同じ。付いていなくても成功） */
export const removeTagAction = defineHandler.withValidator({ body: tagBody })(async (c, { body }) => {
  await requirePageStaff(c);
  const friend = await requireFriendInSelectedAccount(c, body.friendId);
  await detachTagFromStaff(friend.id, body.tagId);
});

const notesBody = z.object({
  friendId: id('友だち'),
  notes: z.string({ error: 'メモは文字で入力してください。' }).max(10_000, { error: 'メモは1万字までです。' }),
});

/** 個別メモを保存する（`PUT /api/chats/:id` の notes と同じ。行が無ければ resolved で作る） */
export const saveNotesAction = defineHandler.withValidator({ body: notesBody })(async (c, { body }) => {
  await requirePageStaff(c);
  const friend = await requireFriendInSelectedAccount(c, body.friendId);
  await updateChatState(friend.id, { notes: body.notes.trim() === '' ? null : body.notes });
});

const statusBody = z.object({
  friendId: id('友だち'),
  status: z.enum(['unread', 'in_progress', 'resolved'], { error: '対応状況の値が正しくありません。' }),
});

/** 対応状況を変える（`PUT /api/chats/:id` の status と同じ） */
export const setStatusAction = defineHandler.withValidator({ body: statusBody })(async (c, { body }) => {
  const staff = await requirePageStaff(c);
  const friend = await requireFriendInSelectedAccount(c, body.friendId);
  await updateChatState(friend.id, { status: body.status });
  // 枠の「未対応」の数を、変えたあとの値にする
  await refreshAdminShell(c, staff);
});
