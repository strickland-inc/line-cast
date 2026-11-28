// PUT・DELETE /api/ad-platforms/:id（owner・admin）。PUT の応答も config を伏せる。DELETE は無い id でも成功
import { defineHandler } from 'void';
import { deleteAdPlatform, updateAdPlatform } from '../../../../src/server/adplatforms';
import { requireRole } from '../../../../src/server/auth';
import { ok } from '../../../../src/server/http';
import { readJsonBody } from '../../../../src/server/webhooks';

export const PUT = defineHandler(requireRole('owner', 'admin'), async (c) =>
  ok(c, await updateAdPlatform(c.req.param('id')!, await readJsonBody(c.req))),
);

export const DELETE = defineHandler(requireRole('owner', 'admin'), async (c) => {
  await deleteAdPlatform(c.req.param('id')!);
  return ok(c, null);
});
