// DELETE /api/images/:key。R2 の画像を消す（staff 認証）。`/` か `\` を含む key は GET と同じく 404
import { defineHandler } from 'void';
import { createStorage } from 'void/storage';
import { ok } from '../../../src/server/http';
import { deleteImage } from '../../../src/server/platform/images';

export const DELETE = defineHandler(async (c) => {
  await deleteImage(createStorage(c.env.IMAGES as R2Bucket), c.req.param('key')!);
  return ok(c, null);
});
