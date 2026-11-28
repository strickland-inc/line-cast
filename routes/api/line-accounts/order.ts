// PATCH /api/line-accounts/order（owner・admin）。表示順をまとめて変える。成功は data なしの `{ success: true }`
import { defineHandler } from 'void';
import { orderBody, updateLineAccountOrder } from '../../../src/server/accounts';
import { requireRole } from '../../../src/server/auth';

export const PATCH = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: orderBody })(async (c, { body }) => {
    await updateLineAccountOrder(body.ordered);
    return c.json({ success: true as const });
  }),
);
