// GET /api/rich-menus（LINE 上のメニュー一覧）と POST（LINE にメニューを作る。本文は検査せずに渡す）。?accountId= で送り先を選ぶ
import { defineHandler } from 'void';
import { ok } from '../../../src/server/http';
import { asRichMenuFailure, createLineRichMenu, listLineRichMenus } from '../../../src/server/richmenus';

export const GET = defineHandler(async (c) =>
  ok(c, await asRichMenuFailure('Failed to fetch rich menus', () => listLineRichMenus(c.req.query('accountId')))),
);

export const POST = defineHandler(async (c) => {
  const data = await asRichMenuFailure('Failed to create rich menu', async () =>
    createLineRichMenu(c.req.query('accountId'), await c.req.json()),
  );
  return ok(c, data, 201);
});
