// フォームのテストのデータと、LIFF の ID トークンと外部 webhook の代わり。
import { forms } from '@schema';
import { vi } from 'vite-plus/test';
import { lineApi, testDb } from '../helpers';

let seq = 0;

export async function createForm(values: Partial<typeof forms.$inferInsert> = {}) {
  const n = ++seq;
  const [row] = await testDb()
    .insert(forms)
    .values({ id: crypto.randomUUID(), name: `Form ${n}`, fields: '[]', ...values })
    .returning();
  return row!;
}

/**
 * `POST /oauth2/v2.1/verify` を、トークン → LINE のユーザー ID の表で答える。
 * `channels` を渡すと、その client_id のときだけ通す
 */
export function mockIdTokens(tokens: Record<string, string>, channels?: string[]): void {
  lineApi.on('POST', '/oauth2/v2.1/verify', (req) => {
    const form = req.form();
    const sub = tokens[form.get('id_token') ?? ''];
    if (!sub || (channels && !channels.includes(form.get('client_id') ?? ''))) {
      return { status: 400, json: { error: 'invalid_request' } };
    }
    return { json: { iss: 'https://access.line.me', sub, aud: form.get('client_id'), exp: 0, iat: 0 } };
  });
}

export interface HookCall {
  method: string;
  url: string;
  headers: Headers;
  body: string;
}

/** 外部 webhook のホストだけ答え、それ以外は LINE の代わりに回す */
export function mockExternalHook(host: string, reply: (call: HookCall) => Response | Promise<Response>): HookCall[] {
  const calls: HookCall[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (new URL(request.url).hostname !== host) return lineApi.fetch(input, init);
    const call: HookCall = { method: request.method, url: request.url, headers: request.headers, body: request.body ? await request.text() : '' };
    calls.push(call);
    return reply(call);
  });
  return calls;
}
