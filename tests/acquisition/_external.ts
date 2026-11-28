// LINE 以外のホストへの fetch を記録して決めた応答を返す（acquisition のテスト用）。LINE のホストは lineApi へ回す。
import { vi } from 'vite-plus/test';
import { lineApi } from '../helpers';

export interface ExternalCall {
  url: string;
  host: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

export function stubExternal(reply: (call: ExternalCall) => Response = () => new Response('ok')): ExternalCall[] {
  const calls: ExternalCall[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (['api.line.me', 'api-data.line.me', 'access.line.me'].includes(url.hostname)) return lineApi.fetch(input, init);
    const headers: Record<string, string> = {};
    request.headers.forEach((v, k) => {
      headers[k] = v;
    });
    const call = { url: request.url, host: url.hostname, method: request.method, headers, body: request.body ? await request.text() : '' };
    calls.push(call);
    return reply(call);
  });
  return calls;
}
