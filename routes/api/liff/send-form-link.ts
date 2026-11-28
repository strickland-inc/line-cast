// POST /api/liff/send-form-link（LIFF。本文の idToken の sub と lineUserId の一致を確かめる）。フォームの案内を push する
import { defineHandler } from 'void';
import { deferFor, sendLiffFormLink, type SendFormLinkBody } from '../../../src/server/liff';

function strings(raw: unknown): SendFormLinkBody {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) if (typeof value === 'string') out[key] = value;
  return out;
}

export const POST = defineHandler(async (c) => {
  const body = strings(await c.req.json().catch(() => null));
  await sendLiffFormLink(body, new URL(c.req.url).origin, deferFor(c));
  return c.json({ success: true as const });
});
