// POST /api/broadcasts/:id/fetch-insight（LINE から insight を取り直して保存）
import { defineHandler } from 'void';
import { refetchInsight } from '../../../../src/server/broadcasts';
import { ok } from '../../../../src/server/http';

export const POST = defineHandler(async (c) => ok(c, await refetchInsight(c.req.param('id')!)));
