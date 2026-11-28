// GET /api/friends/:id（友だち1件、タグ、直近 10 件のフォームの回答）
import { defineHandler } from 'void';
import { getFriendDetail } from '../../../../src/server/crm';
import { ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, await getFriendDetail(c.req.param('id')!)));
