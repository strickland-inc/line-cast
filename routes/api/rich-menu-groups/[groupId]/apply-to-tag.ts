// POST /api/rich-menu-groups/:groupId/apply-to-tag。タグの友だちへ一括で割り当てるか、全員の既定にする。
// 友だちの一括操作なので owner と admin だけ。
import { defineHandler } from 'void';
import { requireRole } from '../../../../src/server/auth';
import { fail, ok } from '../../../../src/server/http';
import { applyGroup, readJsonBody } from '../../../../src/server/richmenus';

export const POST = defineHandler(requireRole('owner', 'admin'), async (c) => {
  const body = ((await readJsonBody(c.req)) ?? {}) as { mode?: unknown; tagId?: unknown };
  const mode = body.mode ?? 'bulk-link';
  if (mode !== 'bulk-link' && mode !== 'set-default') return fail(c, 400, "mode must be 'bulk-link' or 'set-default'");
  if (mode === 'bulk-link' && body.tagId !== null && body.tagId !== undefined && typeof body.tagId !== 'string') {
    return fail(c, 400, 'tagId must be string or null');
  }
  const tagId = typeof body.tagId === 'string' ? body.tagId : null;
  return ok(c, await applyGroup(c.req.param('groupId')!, mode, tagId));
});
