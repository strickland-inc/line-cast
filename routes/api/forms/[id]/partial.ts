// POST /api/forms/:id/partial（公開。LIFF の ID トークンで本人を確かめ、途中の回答を metadata に保存する）
import { defineHandler } from 'void';
import { savePartialAnswers } from '../../../../src/server/forms';
import { fail } from '../../../../src/server/http';

export const POST = defineHandler(async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return fail(c, 400, 'Invalid JSON body');
  }
  const data = body && typeof body === 'object' ? (body as { data?: unknown }).data : undefined;
  if (data !== undefined && (data === null || typeof data !== 'object' || Array.isArray(data))) {
    return fail(c, 400, 'data must be an object');
  }
  await savePartialAnswers(c.req.header('Authorization'), (data as Record<string, unknown> | undefined) ?? {});
  return c.json({ success: true as const });
});
