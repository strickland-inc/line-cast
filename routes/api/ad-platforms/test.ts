// POST /api/ad-platforms/test（owner・admin）。friendId があれば、指定したプラットフォームにだけ試験の CV を送る
import { defineHandler } from 'void';
import { testAdPlatform } from '../../../src/server/adplatforms';
import { requireRole } from '../../../src/server/auth';
import { ok } from '../../../src/server/http';
import { readJsonBody } from '../../../src/server/webhooks';

export const POST = defineHandler(requireRole('owner', 'admin'), async (c) => ok(c, await testAdPlatform(await readJsonBody(c.req))));
