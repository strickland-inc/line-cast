// GET /api/tracked-links（一覧）と POST /api/tracked-links（作成）。staff
import { defineHandler } from 'void';
import { z } from 'zod';
import { createTrackedLink, isHttpDestination, listTrackedLinks, serializeTrackedLink, trackedLinkApiBase } from '../../../src/server/acquisition';
import { fail, ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const [items, base] = await Promise.all([listTrackedLinks(), trackedLinkApiBase(c.req.url)]);
  return ok(c, items.map((item) => serializeTrackedLink(item, base)));
});

const REQUIRED = 'name and originalUrl are required';
const nullableId = z.string().nullish();

const createBody = z.object({
  name: z.string({ error: REQUIRED }).optional(),
  originalUrl: z.string({ error: REQUIRED }).optional(),
  tagId: nullableId,
  scenarioId: nullableId,
  introTemplateId: nullableId,
  rewardTemplateId: nullableId,
  lineAccountId: nullableId,
  ogTitle: nullableId,
  ogDescription: nullableId,
  ogImageUrl: nullableId,
});

export const POST = defineHandler.withValidator({ body: createBody })(async (c, { body }) => {
  if (!body.name?.trim() || !body.originalUrl) return fail(c, 400, REQUIRED);
  if (!isHttpDestination(body.originalUrl)) return fail(c, 400, 'originalUrl must be a valid http or https URL');
  const link = await createTrackedLink({ ...body, name: body.name, originalUrl: body.originalUrl });
  return ok(c, serializeTrackedLink(link, await trackedLinkApiBase(c.req.url)), 201);
});
