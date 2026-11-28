// LINE の API の代わり。setup.ts が全テストで fetch をこれに差し替える。
// 要求を記録し、決めた応答を返す。LINE 以外のホストへの fetch は例外にして、ネットワークに出さない。
import { vi } from 'vite-plus/test';

export const LINE_HOSTS = new Set(['api.line.me', 'api-data.line.me', 'access.line.me']);

export interface RecordedRequest {
  method: string;
  url: string;
  host: string;
  /** パスとクエリ（`/v2/bot/message/push`） */
  path: string;
  pathname: string;
  headers: Record<string, string>;
  bodyText: string;
  /** 本文を JSON として読む */
  json<T = any>(): T;
  /** 本文をフォーム（x-www-form-urlencoded）として読む */
  form(): URLSearchParams;
}

export type MockReply =
  | Response
  | { status?: number; json?: unknown; text?: string; headers?: Record<string, string> };

type Responder = (req: RecordedRequest) => MockReply | Promise<MockReply>;

interface Route {
  method: string;
  path: string | RegExp;
  host?: string;
  responder: Responder;
  once: boolean;
}

let counter = 0;

function toResponse(reply: MockReply): Response {
  if (reply instanceof Response) return reply;
  const headers = new Headers(reply.headers);
  if (!headers.has('x-line-request-id')) headers.set('x-line-request-id', `test-request-${++counter}`);
  if (reply.json !== undefined) {
    headers.set('content-type', 'application/json');
    return new Response(JSON.stringify(reply.json), { status: reply.status ?? 200, headers });
  }
  return new Response(reply.text ?? null, { status: reply.status ?? 200, headers });
}

export class LineApiMock {
  readonly requests: RecordedRequest[] = [];
  private routes: Route[] = [];

  /** 応答を決める。後に足したものが先に当たる。path は pathname（クエリを除く）と比べる */
  on(method: string, path: string | RegExp, reply: MockReply | Responder, options: { once?: boolean; host?: string } = {}): this {
    const responder: Responder = typeof reply === 'function' ? reply : () => reply;
    this.routes.unshift({ method: method.toUpperCase(), path, host: options.host, responder, once: options.once ?? false });
    return this;
  }

  /** 1 回だけ当たる応答 */
  once(method: string, path: string | RegExp, reply: MockReply | Responder): this {
    return this.on(method, path, reply, { once: true });
  }

  /** 記録した要求のうち、メソッドとパスが合うもの */
  calls(method?: string, path?: string | RegExp): RecordedRequest[] {
    return this.requests.filter(
      (r) =>
        (!method || r.method === method.toUpperCase()) &&
        (!path || (typeof path === 'string' ? r.pathname === path : path.test(r.pathname))),
    );
  }

  last(): RecordedRequest | undefined {
    return this.requests.at(-1);
  }

  reset(): void {
    this.requests.length = 0;
    this.routes = [];
  }

  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (!LINE_HOSTS.has(url.hostname)) {
      throw new Error(`tests: network access blocked (${request.method} ${url.origin}). Mock it explicitly.`);
    }
    const bodyText = request.body ? await request.text() : '';
    const headers: Record<string, string> = {};
    request.headers.forEach((value, key) => {
      headers[key] = value;
    });
    const recorded: RecordedRequest = {
      method: request.method.toUpperCase(),
      url: request.url,
      host: url.hostname,
      path: url.pathname + url.search,
      pathname: url.pathname,
      headers,
      bodyText,
      json: () => JSON.parse(bodyText),
      form: () => new URLSearchParams(bodyText),
    };
    this.requests.push(recorded);

    const index = this.routes.findIndex(
      (route) =>
        route.method === recorded.method &&
        (!route.host || route.host === recorded.host) &&
        (typeof route.path === 'string' ? route.path === recorded.pathname : route.path.test(recorded.pathname)),
    );
    if (index < 0) return toResponse({ json: {} });
    const route = this.routes[index]!;
    if (route.once) this.routes.splice(index, 1);
    return toResponse(await route.responder(recorded));
  };
}

/** 全テストで共有する1つ。setup.ts がテストごとに reset する */
export const lineApi = new LineApiMock();

export function installLineMock(): void {
  vi.stubGlobal('fetch', lineApi.fetch);
}

/** LINE の月間上限の 429 */
export function monthlyLimitReply(): MockReply {
  return { status: 429, json: { message: 'You have reached your monthly limit.' } };
}
