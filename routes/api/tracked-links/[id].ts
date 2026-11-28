// GET（クリック履歴つき）・PATCH・DELETE /api/tracked-links/:id。staff
import { defineHandler } from 'void';
import { z } from 'zod';
import {
  TRACKED_LINK_NOT_FOUND,
  deleteTrackedLink,
  getTrackedLinkById,
  listLinkClicks,
  serializeTrackedLink,
  trackedLinkApiBase,
  updateTrackedLink,
} from '../../../src/server/acquisition';
import { fail, ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const id = c.req.param('id')!;
  const link = await getTrackedLinkById(id);
  if (!link) return fail(c, 404, TRACKED_LINK_NOT_FOUND);
  const [clicks, base] = await Promise.all([listLinkClicks(id), trackedLinkApiBase(c.req.url)]);
  return ok(c, { ...serializeTrackedLink(link, base), clicks });
});

const nullable = z.string().nullish();
const patchBody = z.object({
  name: z.string().optional(),
  tagId: nullable,
  scenarioId: nullable,
  introTemplateId: nullable,
  rewardTemplateId: nullable,
  lineAccountId: nullable,
  isActive: z.boolean({ error: 'isActive must be a boolean' }).optional(),
  ogTitle: nullable,
  ogDescription: nullable,
  ogImageUrl: nullable,
});

export const PATCH = defineHandler.withValidator({ body: patchBody })(async (c, { body }) => {
  const link = await updateTrackedLink(c.req.param('id')!, body);
  if (!link) return fail(c, 404, TRACKED_LINK_NOT_FOUND);
  return ok(c, serializeTrackedLink(link, await trackedLinkApiBase(c.req.url)));
});

export const DELETE = defineHandler(async (c) => {
  await deleteTrackedLink(c.req.param('id')!);
  return ok(c, null);
});
