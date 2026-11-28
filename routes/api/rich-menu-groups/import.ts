// POST /api/rich-menu-groups/import?accountId=&richMenuId=。LINE 上の管理外のメニューを取り込み、公開済みにする
import { defineHandler } from 'void';
import { createStorage } from 'void/storage';
import { ok } from '../../../src/server/http';
import { importExternalMenu } from '../../../src/server/richmenus';

export const POST = defineHandler(async (c) => {
  const bucket = createStorage(c.env.IMAGES as R2Bucket);
  return ok(c, await importExternalMenu(bucket, c.req.query('accountId'), c.req.query('richMenuId')));
});
