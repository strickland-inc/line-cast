// POST /api/rich-menus/:id/image。JSON の base64 か、そのままの画像を LINE のメニューに上げる
import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import { asRichMenuFailure, uploadLineRichMenuImage } from '../../../../src/server/richmenus';

export const POST = defineHandler(async (c) => {
  await asRichMenuFailure('Failed to upload rich menu image', () =>
    uploadLineRichMenuImage(c.req.query('accountId'), c.req.param('id')!, c.req.header('content-type') ?? '', c.req),
  );
  return ok(c, null);
});
