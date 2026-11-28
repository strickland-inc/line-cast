// POST /api/meet-callback（Meet Harness から）。staff 認証の代わりに、ヘッダの共有秘密を時間一定で照合する（公開の入口にしない）
import { defineHandler } from 'void';
import { fail, ok } from '../../src/server/http';
import { handleMeetCallback, MEET_CALLBACK_SECRET_HEADER, verifyMeetCallbackSecret, type MeetCallbackBody } from '../../src/server/meet';

export const POST = defineHandler(async (c) => {
  if (!(await verifyMeetCallbackSecret(c.req.header(MEET_CALLBACK_SECRET_HEADER)))) return fail(c, 401, 'Unauthorized');
  const body = (await c.req.json().catch(() => null)) as MeetCallbackBody | null;
  const result = await handleMeetCallback(body && typeof body === 'object' ? body : {});
  if (!result.ok) return fail(c, result.status, result.error);
  return c.json({ success: true as const });
});
