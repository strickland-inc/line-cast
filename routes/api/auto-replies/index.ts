// GET /api/auto-replies（全員。?accountId でそのアカウントとアカウント未指定の行。アカウントごとに実際に返信するかつき）
// POST /api/auto-replies（owner・admin。作成）
import { defineHandler } from 'void';
import { z } from 'zod';
import { requireRole } from '../../../src/server/auth';
import { createAutoReply, createAutoReplyBody, listAutoReplies } from '../../../src/server/autoreplies';
import { ok } from '../../../src/server/http';

export const GET = defineHandler.withValidator({ query: z.object({ accountId: z.string().optional() }) })(
  async (c, { query }) => ok(c, await listAutoReplies(query.accountId || undefined)),
);

export const POST = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: createAutoReplyBody })(async (c, { body }) => ok(c, await createAutoReply(body), 201)),
);
