// POST /api/webhooks/incoming/:id/receive（公開。guard.ts の PUBLIC_API_RULES）。
// 外部システムの受信口。`X-Webhook-Timestamp`（UNIX 秒）と、`<timestamp>.<生の本文>` の HMAC-SHA256 を
// `X-Webhook-Signature` に求め、前後5分を過ぎたものは拒む（再送で通さない）。
// タイムスタンプの無い送り手（本文だけの署名）も受けるが、同じ署名の 24 時間以内の再送は処理せず 200 で返す。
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
  // friendId が無いので、スコアと広告 CV は動かない
  await fireEvent({
    type: `incoming_webhook.${webhook.sourceType}`,
    friendId: null,
    lineAccountId: null,
    eventData: { webhookId: webhook.id, source: webhook.sourceType, payload },
  });
  return ok(c, { received: true, source: webhook.sourceType });
});
