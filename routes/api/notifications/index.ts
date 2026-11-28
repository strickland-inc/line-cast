// GET /api/notifications（`?status=&limit=&lineAccountId=`、既定 100 件）
import { defineHandler } from 'void';
import { ok } from '../../../src/server/http';
import { listNotifications } from '../../../src/server/notifications';

export const GET = defineHandler(async (c) =>
  ok(
    c,
    await listNotifications({
      status: c.req.query('status') || undefined,
      limit: c.req.query('limit'),
      lineAccountId: c.req.query('lineAccountId') || undefined,
    }),
  ),
);
