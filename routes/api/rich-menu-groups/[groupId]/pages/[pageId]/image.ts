import { defineHandler } from 'void';
import { createStorage } from 'void/storage';
import { ok } from '../../../../../../src/server/http';
import { uploadPageImage } from '../../../../../../src/server/richmenus';

export const POST = defineHandler(async (c) => {
  const bucket = createStorage(c.env.IMAGES as R2Bucket);
  const contentType = c.req.header('content-type') ?? '';
  const bytes = contentType === 'image/png' || contentType === 'image/jpeg' ? new Uint8Array(await c.req.arrayBuffer()) : new Uint8Array();
  return ok(c, await uploadPageImage(bucket, c.req.param('groupId')!, c.req.param('pageId')!, contentType, bytes));
});
