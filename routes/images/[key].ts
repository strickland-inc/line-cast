// GET /images/:key。R2 の画像を返す。公開（/api の外なので認証の門を通らない）。
// 直下の `{uuid}.{ext}` だけを返し、`/` か `\` を含む key（`%2F` を戻したものを含む）は 404
import { defineHandler } from 'void';
import { createStorage } from 'void/storage';
import { fail } from '../../src/server/http';
import { IMAGE_NOT_FOUND, imageResponse } from '../../src/server/platform/images';

export const GET = defineHandler(async (c) => {
  const res = await imageResponse(createStorage(c.env.IMAGES as R2Bucket), c.req.param('key')!);
  return res ?? fail(c, 404, IMAGE_NOT_FOUND);
});
