// レート制限。
// isolate のメモリ上のスライディングウィンドウなので、コールドスタートで数え直しになる。
// 長期の上限ではなく、短い時間の集中を止めるためのもの。
import type { Context, MiddlewareHandler } from 'hono';
import { SESSION_COOKIE, parseCookieHeader } from './auth/cookies';

const WINDOW_MS = 60_000;
export const AUTHENTICATED_MAX = 1000;
export const UNAUTHENTICATED_MAX = 100;
/** トークンつきの要求の IP ごとの天井。偽のトークンを替えながら枠を増やすのを止める */
export const IP_CEILING_MAX = 3000;

const PRUNE_INTERVAL_MS = 60_000;
const store = new Map<string, number[]>();
let lastPrune = Date.now();

function prune(now: number): void {
  if (now - lastPrune < PRUNE_INTERVAL_MS) return;
  lastPrune = now;
  const cutoff = now - WINDOW_MS;
  for (const [key, stamps] of store) {
    const kept = stamps.filter((t) => t > cutoff);
    if (kept.length === 0) store.delete(key);
    else store.set(key, kept);
  }
}

function check(key: string, max: number): { ok: boolean; remaining: number; retryAfter: number } {
  const now = Date.now();
  prune(now);
  const cutoff = now - WINDOW_MS;
  const stamps = (store.get(key) ?? []).filter((t) => t > cutoff);
  if (stamps.length >= max) {
    store.set(key, stamps);
    const retryAfter = Math.ceil((stamps[0]! + WINDOW_MS - now) / 1000);
    return { ok: false, remaining: 0, retryAfter: Math.max(retryAfter, 1) };
  }
  stamps.push(now);
  store.set(key, stamps);
  return { ok: true, remaining: max - stamps.length, retryAfter: 0 };
}

export function resetRateLimits(): void {
  store.clear();
  lastPrune = Date.now();
}

/** 未認証の入口（IP ごとに 100 回/分） */
const UNAUTHENTICATED_PATHS: Array<string | RegExp> = ['/webhook', /^\/api\/forms\/[^/]+\/submit$/];

function isUnauthenticatedPath(path: string): boolean {
  return UNAUTHENTICATED_PATHS.some((p) => (typeof p === 'string' ? path === p : p.test(path)));
}

/** 制限の対象外。Void の内部の `/__void` を含む */
function isExempt(path: string): boolean {
  return (
    path === '/docs' ||
    path === '/openapi.json' ||
    path.startsWith('/r/') ||
    path.startsWith('/__void') ||
    // Vite の開発用のモジュールと、ビルド済みの静的ファイル。数えると開発中の画面が壊れる
    path.startsWith('/@') ||
    path.startsWith('/node_modules/') ||
    path.startsWith('/src/') ||
    path.startsWith('/pages/') ||
    path.startsWith('/assets/')
  );
}

export function clientIp(c: Context): string {
  return (
    c.req.header('cf-connecting-ip') ||
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
    c.req.header('x-real-ip') ||
    '0.0.0.0'
  );
}

function requestToken(c: Context): string | null {
  const header = c.req.header('Authorization');
  if (header?.startsWith('Bearer ')) return header.slice(7);
  return parseCookieHeader(c.req.header('Cookie'))[SESSION_COOKIE] || null;
}

function tooMany(c: Context, retryAfter: number) {
  return c.json(
    { success: false as const, error: 'Too many requests. Please try again later.' },
    { status: 429, headers: { 'Retry-After': String(retryAfter) } },
  );
}

export const rateLimit: MiddlewareHandler = async (c, next) => {
  const path = new URL(c.req.url).pathname;
  if (isExempt(path)) return next();

  let key: string;
  let max: number;
  const token = isUnauthenticatedPath(path) ? null : requestToken(c);
  if (token) {
    // トークンは先頭 16 文字だけを鍵にする（秘密の全体を持たない）
    key = `key:${token.slice(0, 16)}`;
    max = AUTHENTICATED_MAX;
    const ceiling = check(`ip-ceiling:${clientIp(c)}`, IP_CEILING_MAX);
    if (!ceiling.ok) return tooMany(c, ceiling.retryAfter);
  } else {
    key = `ip:${clientIp(c)}`;
    max = UNAUTHENTICATED_MAX;
  }

  const result = check(key, max);
  if (!result.ok) return tooMany(c, result.retryAfter);

  await next();
  c.header('X-RateLimit-Remaining', String(result.remaining));
};
