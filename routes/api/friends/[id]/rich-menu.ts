// GET・POST・DELETE /api/friends/:friendId/rich-menu。
// 友だち 1 人のメニュー。トークンは友だちのアカウント（無ければ既定）
import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import {
  asRichMenuFailure,
  getFriendRichMenu,
  linkFriendRichMenu,
  unlinkFriendRichMenu,
} from '../../../../src/server/richmenus';

export const GET = defineHandler(async (c) =>
  ok(c, await asRichMenuFailure('Failed to fetch friend rich menu', () => getFriendRichMenu(c.req.param('id')!))),
);

export const POST = defineHandler(async (c) => {
  await asRichMenuFailure('Failed to link rich menu to friend', async () => {
    const body = (await c.req.json()) as { richMenuId?: unknown } | null;
    await linkFriendRichMenu(c.req.param('id')!, body?.richMenuId);
  });
  return ok(c, null);
});

export const DELETE = defineHandler(async (c) => {
  await asRichMenuFailure('Failed to unlink rich menu from friend', () => unlinkFriendRichMenu(c.req.param('id')!));
  return ok(c, null);
});
