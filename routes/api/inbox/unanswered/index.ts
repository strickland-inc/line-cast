// GET /api/inbox/unanswered（未返信の友だち。page 既定 1、pageSize 既定 50・上限 2000）
import { defineHandler } from 'void';
import { computeUnansweredInbox } from '../../../../src/server/chats';
import { ok } from '../../../../src/server/http';

const int = (raw: string | undefined) => (raw ? Number.parseInt(raw, 10) : undefined);

export const GET = defineHandler(async (c) =>
  ok(
    c,
    await computeUnansweredInbox({
      q: c.req.query('q') || undefined,
      account: c.req.query('account') || undefined,
      minWaitMinutes: int(c.req.query('minWaitMinutes')),
      page: int(c.req.query('page')),
      pageSize: int(c.req.query('pageSize')),
    }),
  ),
);
