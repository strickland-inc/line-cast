// 予約・イベント・ウェビナー・Meet のテストの道具。
// - LIFF の ID トークン: lineApi の POST /oauth2/v2.1/verify を、トークン → sub の表で答える
// - Google: oauth2.googleapis.com と www.googleapis.com への fetch を、決めた応答で返す（それ以外は lineApi へ）
import { vi } from 'vite-plus/test';
import { lineApi } from '../helpers';

/** ID トークン → LINE の userId。表に無いトークンは 400 */
export function mockLiffTokens(tokens: Record<string, string>): void {
  lineApi.on('POST', '/oauth2/v2.1/verify', (req) => {
    const sub = tokens[req.form().get('id_token') ?? ''];
    return sub ? { json: { sub, aud: req.form().get('client_id'), iss: 'https://access.line.me' } } : { status: 400, json: { error: 'invalid_request' } };
  });
}

export interface GoogleRequest {
  method: string;
  url: URL;
  headers: Headers;
  bodyText: string;
  json<T = any>(): T;
  form(): URLSearchParams;
}

type GoogleReply = { status?: number; json?: unknown; text?: string };
type GoogleRoute = { method: string; match: (url: URL) => boolean; reply: (req: GoogleRequest) => GoogleReply | Promise<GoogleReply> };

const GOOGLE_HOSTS = new Set(['oauth2.googleapis.com', 'www.googleapis.com', 'accounts.google.com']);

export class GoogleMock {
  readonly requests: GoogleRequest[] = [];
  private routes: GoogleRoute[] = [];

  /** 後に足したものが先に当たる。path は pathname と比べる（文字列なら完全一致、RegExp なら test） */
  on(method: string, path: string | RegExp, reply: GoogleReply | ((req: GoogleRequest) => GoogleReply | Promise<GoogleReply>)): this {
    const match = (url: URL) => (typeof path === 'string' ? url.pathname === path : path.test(url.pathname));
    this.routes.unshift({ method: method.toUpperCase(), match, reply: typeof reply === 'function' ? reply : () => reply });
    return this;
  }

  calls(method?: string, path?: string | RegExp): GoogleRequest[] {
    return this.requests.filter(
      (r) => (!method || r.method === method.toUpperCase()) && (!path || (typeof path === 'string' ? r.url.pathname === path : path.test(r.url.pathname))),
    );
  }

  /** よく使う応答: トークンの更新、FreeBusy（予定なし）、events.list（空） */
  calendarDefaults(): this {
    this.on('POST', '/token', { json: { access_token: 'google-access-token', expires_in: 3600 } });
    this.on('POST', '/calendar/v3/freeBusy', (req) => {
      const id = req.json().items?.[0]?.id ?? 'primary';
      return { json: { calendars: { [id]: { busy: [] } } } };
    });
    this.on('GET', /^\/calendar\/v3\/calendars\/[^/]+\/events$/, { json: { items: [] } });
    return this;
  }

  install(): void {
    const fallback = lineApi.fetch;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      if (!GOOGLE_HOSTS.has(url.hostname)) return fallback(input, init);
      const bodyText = request.body ? await request.text() : '';
      const recorded: GoogleRequest = {
        method: request.method.toUpperCase(),
        url,
        headers: request.headers,
        bodyText,
        json: () => JSON.parse(bodyText),
        form: () => new URLSearchParams(bodyText),
      };
      this.requests.push(recorded);
      const route = this.routes.find((r) => r.method === recorded.method && r.match(url));
      if (!route) throw new Error(`tests: unmocked Google request ${recorded.method} ${url.href}`);
      const reply = await route.reply(recorded);
      const headers = new Headers();
      if (reply.json !== undefined) {
        headers.set('content-type', 'application/json');
        return new Response(JSON.stringify(reply.json), { status: reply.status ?? 200, headers });
      }
      return new Response(reply.text ?? null, { status: reply.status ?? 200, headers });
    });
  }
}

/** テストごとに作り、install() する */
export function mockGoogle(): GoogleMock {
  const mock = new GoogleMock();
  mock.install();
  return mock;
}

/** 32 バイトの鍵（base64url）。テスト用の作り物 */
export const TEST_TOKEN_KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
