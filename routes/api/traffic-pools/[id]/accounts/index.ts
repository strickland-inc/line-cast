// GET /api/traffic-pools/:id/accounts（staff）と POST（owner・admin。応答は snake_case の生の行）
import { defineHandler } from 'void';
import { z } from 'zod';
import { addPoolAccount, listPoolAccounts, rawPoolAccount } from '../../../../../src/server/acquisition';
import { requireRole } from '../../../../../src/server/auth';
import { fail, ok } from '../../../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, await listPoolAccounts(c.req.param('id')!)));

const REQUIRED = 'lineAccountId is required';
const postBody = z.object({ lineAccountId: z.string({ error: REQUIRED }).optional() });

export const POST = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: postBody })(async (c, { body }) => {
    if (!body.lineAccountId) return fail(c, 400, REQUIRED);
    return ok(c, rawPoolAccount(await addPoolAccount(c.req.param('id')!, body.lineAccountId)), 201);
  }),
);
