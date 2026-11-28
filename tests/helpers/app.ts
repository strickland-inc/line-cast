// ルートを、本番と同じ順のグローバル middleware ごと呼ぶ。
// middleware/ と routes/ をファイル名から組み立てるので、ルートを足せばテストからそのまま呼べる。
/// <reference types="vite/client" />
import { Hono, type MiddlewareHandler } from 'hono';
import { convertReturnValue } from 'void/response';
import { testD1 } from './db';
import { MemoryR2Bucket } from './r2';

type Module = Record<string, unknown>;

const middlewareModules = import.meta.glob<Module>('../../middleware/*.{ts,tsx}');
const routeModules = import.meta.glob<Module>('../../routes/**/*.{ts,tsx}');

interface RouteEntry {
  pattern: string;
  ranks: number[];
  load: () => Promise<Module>;
}

/** routes/ のファイル名を Hono のパスに直す（Void の server-routing.md の規則） */
export function routePattern(file: string): { pattern: string; ranks: number[] } | null {
  let rel = file.replace(/^.*?\/routes\//, '').replace(/\.(ts|tsx)$/, '');
  if (rel.endsWith('.prod')) return null;
  rel = rel.replace(/\.dev$/, '');
  const segments: string[] = [];
  const ranks: number[] = [];
  for (const seg of rel.split('/')) {
    if (seg.startsWith('_') || (seg.startsWith('.') && seg !== '.well-known')) return null;
    if (/^\(.+\)$/.test(seg)) continue;
    if (seg === '[...]') {
      segments.push('*');
      ranks.push(2);
    } else if (/^\[\.\.\..+\]$/.test(seg)) {
      segments.push(`:${seg.slice(4, -1)}{.+}`);
      ranks.push(2);
    } else if (/^\[.+\]$/.test(seg)) {
      segments.push(`:${seg.slice(1, -1)}`);
      ranks.push(1);
    } else {
      segments.push(seg);
      ranks.push(0);
    }
  }
  if (segments.at(-1) === 'index') {
    segments.pop();
    ranks.pop();
  }
  return { pattern: `/${segments.join('/')}`, ranks };
}

function compareRanks(a: number[], b: number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return a[i]! - b[i]!;
  }
  return a.length - b.length;
}

const routes: RouteEntry[] = Object.entries(routeModules)
  .flatMap(([file, load]) => {
    const parsed = routePattern(file);
    return parsed ? [{ ...parsed, load }] : [];
  })
  .sort((a, b) => compareRanks(a.ranks, b.ranks));

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];

/** 本番と同じ middleware と routes を載せた Hono のアプリ */
export async function createTestApp(): Promise<Hono> {
  const app = new Hono();
  for (const file of Object.keys(middlewareModules).sort()) {
    const mod = await middlewareModules[file]!();
    app.use(mod.default as MiddlewareHandler);
  }
  for (const route of routes) {
    app.all(route.pattern, async (c, next) => {
      const mod = await route.load();
      const method = c.req.method === 'HEAD' && !mod.HEAD ? 'GET' : c.req.method;
      const hasMethodExports = METHODS.some((m) => typeof mod[m] === 'function');
      const handler = (hasMethodExports ? mod[method] : mod.default) as ((c: unknown) => unknown) | undefined;
      if (typeof handler !== 'function') return next();
      return convertReturnValue(await handler(c));
    });
  }
  return app;
}

let appPromise: Promise<Hono> | null = null;

/** テストファイルの中で使い回すアプリ */
export function testApp(): Promise<Hono> {
  appPromise ??= createTestApp();
  return appPromise;
}

// ---------------------------------------------------------------------------
// 呼び出し
// ---------------------------------------------------------------------------

export interface CallOptions {
  /** JSON の本文（Content-Type: application/json を付ける） */
  json?: unknown;
  /** そのまま送る本文 */
  body?: BodyInit;
  headers?: Record<string, string>;
  /** Cookie ヘッダに入れる値 */
  cookies?: Record<string, string>;
  /** Authorization: Bearer に入れる値 */
  bearer?: string;
  /** 既定は https://linecast.test */
  origin?: string;
}

export interface TestResponse {
  status: number;
  headers: Headers;
  text: string;
  /** 本文を JSON として読む */
  json<T = any>(): T;
  /** Set-Cookie を名前で引く。属性は小文字の名前 */
  setCookie(name: string): { value: string; attributes: Record<string, string | true> } | null;
  setCookies: string[];
  raw: Response;
}

/** waitUntil に渡された処理（テストで await できるよう集める） */
export const pendingWaitUntil: Promise<unknown>[] = [];

/** waitUntil に渡された処理を全部待つ */
export async function flushWaitUntil(): Promise<void> {
  while (pendingWaitUntil.length > 0) await Promise.allSettled(pendingWaitUntil.splice(0));
}

let images = new MemoryR2Bucket();

/** `c.env.IMAGES` に入るメモリ上の R2。setup.ts がテストごとに空にする */
export function testImages(): MemoryR2Bucket {
  return images;
}

export function resetTestBindings(): void {
  images = new MemoryR2Bucket();
  pendingWaitUntil.length = 0;
}

/** アプリにリクエストを送る */
export async function call(method: string, path: string, options: CallOptions = {}): Promise<TestResponse> {
  const app = await testApp();
  const headers = new Headers(options.headers);
  let body = options.body;
  if (options.json !== undefined) {
    body = JSON.stringify(options.json);
    if (!headers.has('content-type')) headers.set('content-type', 'application/json');
  }
  if (options.bearer) headers.set('authorization', `Bearer ${options.bearer}`);
  if (options.cookies) {
    const cookie = Object.entries(options.cookies)
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('; ');
    headers.set('cookie', headers.has('cookie') ? `${headers.get('cookie')}; ${cookie}` : cookie);
  }
  const url = new URL(path, options.origin ?? 'https://linecast.test');
  const executionCtx = {
    waitUntil: (p: Promise<unknown>) => void pendingWaitUntil.push(p),
    passThroughOnException: () => {},
    props: {},
  };
  const raw = await app.request(url.toString(), { method, headers, body }, { DB: testD1(), IMAGES: images }, executionCtx);
  const text = await raw.clone().text();
  const setCookies = raw.headers.getSetCookie();
  return {
    status: raw.status,
    headers: raw.headers,
    text,
    json: () => JSON.parse(text),
    setCookies,
    setCookie(name) {
      const line = setCookies.find((c) => c.startsWith(`${name}=`));
      if (!line) return null;
      const [pair, ...attrs] = line.split(';').map((s) => s.trim());
      const attributes: Record<string, string | true> = {};
      for (const attr of attrs) {
        const [k, ...v] = attr.split('=');
        attributes[k!.toLowerCase()] = v.length ? v.join('=') : true;
      }
      return { value: decodeURIComponent(pair!.slice(name.length + 1)), attributes };
    },
    raw,
  };
}

/** 管理画面の cookie セッション（CSRF つき）。call の options に広げて使う */
export function cookieSession(apiKey: string, csrfToken = 'test-csrf-token'): Pick<CallOptions, 'cookies' | 'headers'> {
  return {
    cookies: { lh_admin_session: apiKey, lh_csrf: csrfToken },
    headers: { 'X-CSRF-Token': csrfToken },
  };
}
