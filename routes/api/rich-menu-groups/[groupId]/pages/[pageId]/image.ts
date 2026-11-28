// POST /api/rich-menu-groups/:groupId/pages/:pageId/image。本文はそのままの画像（image/png か image/jpeg）
import { defineHandler } from 'void';
import { createStorage } from 'void/storage';
import { ok } from '../../../../../../src/server/http';
import { uploadPageImage } from '../../../../../../src/server/richmenus';

export const POST = defineHandler(async (c) => {
  const bucket = createStorage(c.env.IMAGES as R2Bucket);
  const contentType = c.req.header('content-type') ?? '';
  // 型が違うときは本文を読まずに断る
  const bytes = contentType === 'image/png' || contentType === 'image/jpeg' ? new Uint8Array(await c.req.arrayBuffer()) : new Uint8Array();
  return ok(c, await uploadPageImage(bucket, c.req.param('groupId')!, c.req.param('pageId')!, contentType, bytes));
});
