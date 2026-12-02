import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import { handleStripeWebhook } from '../../../../src/server/stripe';

export const POST = defineHandler(async (c) => {
  const result = await handleStripeWebhook(await c.req.text(), c.req.header('Stripe-Signature'));
  if (result.alreadyProcessed) return ok(c, { message: 'Already processed' });
  return ok(c, result.event);
});
