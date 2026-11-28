// GET /api/webhooks/outgoing（一覧）、POST（owner・admin。作成。secret はこの応答でだけ返す）
import { defineHandler } from 'void';
import { requireRole } from '../../../../src/server/auth';
import { ok } from '../../../../src/server/http';
import { createOutgoingWebhook, listOutgoingWebhooks, readJsonBody } from '../../../../src/server/webhooks';

export const GET = defineHandler(async (c) => ok(c, await listOutgoingWebhooks()));

export const POST = defineHandler(requireRole('owner', 'admin'), async (c) =>
  ok(c, await createOutgoingWebhook(await readJsonBody(c.req)), 201),
);
