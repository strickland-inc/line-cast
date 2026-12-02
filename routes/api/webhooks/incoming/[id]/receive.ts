import { defineHandler } from 'void';
import { fireEvent } from '../../../../../src/server/events/bus';
import { ok } from '../../../../../src/server/http';
import { WEBHOOK_SIGNATURE_HEADER, WEBHOOK_TIMESTAMP_HEADER, verifyIncomingDelivery } from '../../../../../src/server/webhooks';

export const POST = defineHandler(async (c) => {
  const { webhook, payload, duplicate } = await verifyIncomingDelivery({
    id: c.req.param('id')!,
    rawBody: await c.req.text(),
    signature: c.req.header(WEBHOOK_SIGNATURE_HEADER),
    timestamp: c.req.header(WEBHOOK_TIMESTAMP_HEADER),
  });
  if (duplicate) return ok(c, { received: true, source: webhook.sourceType, duplicate: true });
  await fireEvent({
    type: `incoming_webhook.${webhook.sourceType}`,
    friendId: null,
    lineAccountId: null,
    eventData: { webhookId: webhook.id, source: webhook.sourceType, payload },
  });
  return ok(c, { received: true, source: webhook.sourceType });
});
