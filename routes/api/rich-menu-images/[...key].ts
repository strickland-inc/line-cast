// GET /api/rich-menu-images/:key（key は / を含む）。エディタの <img> 用に R2 の画像を返す（認証の門の公開リストにある）。
// 公開なので `rich-menus/` の下だけを返す。無ければ Hono の既定の 404（JSON ではない）
import { defineHandler } from 'void';
import { createStorage } from 'void/storage';
import { readEditorImage } from '../../../src/server/richmenus';

export const GET = defineHandler(async (c) => {
  const image = await readEditorImage(createStorage(c.env.IMAGES as R2Bucket), c.req.param('key') ?? '');
  return image ?? c.text('404 Not Found', 404);
});
