// POST /api/broadcasts/dedup-preview（複数アカウントの重複除外の試算。全員が使える）
import { defineHandler } from 'void';
import { dedupPreview, readJson } from '../../../src/server/broadcasts';
import { ok } from '../../../src/server/http';

export const POST = defineHandler(async (c) => ok(c, await dedupPreview(await readJson(c.req))));
