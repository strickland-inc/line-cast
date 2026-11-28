// GET・PUT /api/webinars/:id/ctas（CTA カード。PUT は owner・admin。20 件までの丸ごと置き換え）
import { defineHandler } from 'void';
import { requireRole } from '../../../../src/server/auth';
import { ok } from '../../../../src/server/http';
import { getCtas, putCtas } from '../../../../src/server/webinars';

export const GET = defineHandler(async (c) => ok(c, await getCtas(c.req.param('id')!)));

export const PUT = defineHandler(requireRole('owner', 'admin'), async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  return ok(c, await putCtas(c.req.param('id')!, body ?? {}));
});
