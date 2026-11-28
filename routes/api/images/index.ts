// POST /api/images。画像を R2 に上げ、公開 URL を返す（staff 認証）
import { defineHandler } from 'void';
import { env } from 'void/env';
import { createStorage } from 'void/storage';
import { ok } from '../../../src/server/http';
import { readImageUpload, uploadImage } from '../../../src/server/platform/images';

export const POST = defineHandler(async (c) => {
  const input = await readImageUpload(c.req.raw);
  const baseUrl = env.WORKER_URL || new URL(c.req.url).origin;
  const image = await uploadImage(createStorage(c.env.IMAGES as R2Bucket), input, baseUrl);
  return ok(c, image, 201);
});
