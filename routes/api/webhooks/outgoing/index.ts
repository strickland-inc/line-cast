import { defineHandler } from 'void';
import { requireRole } from '../../../../src/server/auth';
import { ok } from '../../../../src/server/http';
import { createOutgoingWebhook, listOutgoingWebhooks, readJsonBody } from '../../../../src/server/webhooks';

export const GET = defineHandler(async (c) => ok(c, await listOutgoingWebhooks()));

export const POST = defineHandler(requireRole('owner', 'admin'), async (c) =>
  ok(c, await createOutgoingWebhook(await readJsonBody(c.req)), 201),
);
