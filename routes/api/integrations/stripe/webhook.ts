// POST /api/integrations/stripe/webhook（公開。guard.ts の PUBLIC_API_RULES）。Stripe の署名と5分の期限を必ず確かめる
import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import { handleStripeWebhook } from '../../../../src/server/stripe';

export const POST = defineHandler(async (c) => {
  const result = await handleStripeWebhook(await c.req.text(), c.req.header('Stripe-Signature'));
  if (result.alreadyProcessed) return ok(c, { message: 'Already processed' });
  return ok(c, result.event);
});
