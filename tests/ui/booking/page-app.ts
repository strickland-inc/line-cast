// 予約・イベント・設定の管理画面の loader と action を、ページの .server.ts から直接呼ぶ道具（tests/ui/settings からも使う）。
// Void の pages の経路と同じく、GET は loader、POST の `?<名前>` は actions[名前] を呼ぶ。
// 選択中のアカウントは shared の adminShell.selectedAccountId に入れる（middleware/07.admin-shell.ts の代わり）。
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { ValidationError } from 'void/handler';
import { testD1, testImages } from '../../helpers';

type Handler = (c: unknown) => unknown;

export interface PageModule {
  loader?: Handler;
  action?: Handler;
  actions?: Record<string, Handler>;
}

export interface PageCallOptions {
  /** スタッフの api_key。cookie の lh_admin_session に入れる。省くと未ログイン */
  apiKey?: string;
  /** サイドバーで選んだアカウント */
  accountId?: string | null;
  /** action の本文（JSON） */
  json?: unknown;
  /** action の本文（multipart など） */
  body?: BodyInit;
  headers?: Record<string, string>;
}

export interface PageResponse {
  status: number;
  headers: Headers;
  text: string;
  json<T = any>(): T;
  /** action が setActionResult() で置いた値 */
  shared: Record<string, unknown>;
}

function pageApp(path: string, mod: PageModule, accountId: string | null | undefined) {
  const app = new Hono();
  app.use(async (c, next) => {
    c.set('shared' as never, { adminShell: { selectedAccountId: accountId ?? null } } as never);
    await next();
  });
  app.onError((err) => {
    if (err instanceof ValidationError) return Response.json({ errors: err.errors }, { status: 422 });
    if (err instanceof HTTPException) {
      if (err.res) return err.getResponse();
      return Response.json({ error: err.message }, { status: err.status });
    }
    throw err;
  });
  app.get(path, async (c) => {
    if (!mod.loader) return c.notFound();
    const data = await mod.loader(c);
    if (data instanceof Response) return data;
    return c.json({ props: data ?? null, shared: c.get('shared' as never) ?? {} });
  });
  app.on(['POST', 'PUT', 'PATCH', 'DELETE'], path, async (c) => {
    const name = [...new URL(c.req.url).searchParams.keys()].find((k) => mod.actions?.[k]);
    const handler = name ? mod.actions![name] : (mod.actions?.default ?? mod.action);
    if (!handler) return c.text('no action', 405);
    const out = await handler(c);
    if (out instanceof Response) return out;
    return c.json({ ok: true, shared: c.get('shared' as never) ?? {} });
  });
  return app;
}

/**
 * `path` はページの URL（例 `/admin/scenarios`）。action は `/admin/scenarios?create` のように名前を付ける。
 */
export async function callPage(mod: PageModule, method: string, url: string, options: PageCallOptions = {}): Promise<PageResponse> {
  const target = new URL(url, 'https://linecast.test');
  const app = pageApp(target.pathname, mod, options.accountId);
  const headers = new Headers(options.headers);
  if (options.apiKey) headers.set('cookie', `lh_admin_session=${options.apiKey}`);
  let body = options.body;
  if (options.json !== undefined) {
    body = JSON.stringify(options.json);
    headers.set('content-type', 'application/json');
  }
  const executionCtx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} };
  const raw = await app.request(target.toString(), { method, headers, body }, { DB: testD1(), IMAGES: testImages() }, executionCtx);
  const text = await raw.text();
  let parsed: any = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  return {
    status: raw.status,
    headers: raw.headers,
    text,
    json: () => parsed,
    shared: (parsed && typeof parsed === 'object' && parsed.shared) || {},
  };
}

/** loader の props を読む（200 を確かめてから） */
export async function loadProps<T = any>(mod: PageModule, url: string, options: PageCallOptions = {}): Promise<T> {
  const res = await callPage(mod, 'GET', url, options);
  if (res.status !== 200) throw new Error(`loader ${url} returned ${res.status}: ${res.text}`);
  return res.json().props as T;
}
