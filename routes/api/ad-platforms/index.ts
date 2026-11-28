// GET /api/ad-platforms（一覧。config は伏せる）、POST（owner・admin。登録。応答でも config を伏せる）
import { defineHandler } from 'void';
import { createAdPlatform, listAdPlatforms } from '../../../src/server/adplatforms';
import { requireRole } from '../../../src/server/auth';
import { ok } from '../../../src/server/http';
import { readJsonBody } from '../../../src/server/webhooks';

export const GET = defineHandler(async (c) => ok(c, await listAdPlatforms()));

export const POST = defineHandler(requireRole('owner', 'admin'), async (c) =>
  ok(c, await createAdPlatform(await readJsonBody(c.req)), 201),
);
