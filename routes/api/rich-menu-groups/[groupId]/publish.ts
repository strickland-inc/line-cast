import { defineHandler } from 'void';
import { createStorage } from 'void/storage';
import { ok } from '../../../../src/server/http';
import { publishGroup } from '../../../../src/server/richmenus';

export const POST = defineHandler(async (c) =>
  ok(c, await publishGroup(c.req.param('groupId')!, createStorage(c.env.IMAGES as R2Bucket))),
);
