import { defineHandler } from 'void';
import { requireRole } from '../../../../src/server/auth';
import { ok } from '../../../../src/server/http';
import { createIncomingWebhook, listIncomingWebhooks, readJsonBody } from '../../../../src/server/webhooks';

export const GET = defineHandler(async (c) => ok(c, await listIncomingWebhooks()));

export const POST = defineHandler(requireRole('owner', 'admin'), async (c) =>
  ok(c, await createIncomingWebhook(await readJsonBody(c.req)), 201),
);
