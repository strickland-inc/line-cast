// GET /api/webinars（一覧。アカウントで絞らない）
// POST /api/webinars（owner・admin。作成。成功は 201 でなく 200）
import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { ok } from '../../../src/server/http';
import { createWebinar, listWebinars, serializeWebinar } from '../../../src/server/webinars';

export const GET = defineHandler(async (c) => ok(c, (await listWebinars()).map(serializeWebinar)));

export const POST = defineHandler(requireRole('owner', 'admin'), async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  return ok(c, serializeWebinar(await createWebinar(body ?? {})));
});
