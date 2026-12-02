import { defineHandler } from 'void';
import { ok, readLimitOffset } from '../../../../src/server/http';
import { STRIPE_EVENTS_DEFAULT_LIMIT, STRIPE_EVENTS_MAX_LIMIT, listStripeEvents } from '../../../../src/server/stripe';

export const GET = defineHandler(async (c) => {
  const { limit } = readLimitOffset(c, { defaultLimit: STRIPE_EVENTS_DEFAULT_LIMIT, maxLimit: STRIPE_EVENTS_MAX_LIMIT });
  return ok(c, await listStripeEvents({ friendId: c.req.query('friendId') || undefined, eventType: c.req.query('eventType') || undefined, limit }));
});
