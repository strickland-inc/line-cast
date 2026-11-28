// 開発のときだけ使う、LIFF SDK と LIFF の API の偽物。LINE のアプリも本物の ID トークンも無い手元で、
// 画面を描いて撮るために使う。`npm run dev` で `/?liffMock=1&page=...` を開く。
//
// 本番には入らない仕組みは2重にしてある。
// 1. pages/index.server.ts の loader は import.meta.env.DEV のときだけ `liffMock` を読む
// 2. LiffApp は import.meta.env.DEV のときだけこのファイルを import する（build では分岐ごと消える）
//
// 印（`?liffMock=` にカンマで並べる）
// - `1`        友だち・LINE アプリの中・API は正常
// - `stranger` 友だちでない。1回目の getFriendship だけ false（画面を裏へ回して戻すと追加済みになる）
// - `browser`  LINE アプリの外（isInClient が false）
// - `empty`    一覧を空で返す（画面ごとの fixtures が見る）
// - `fail`     起動に要る API 以外を 500 にする
// - `slow`     API の応答を 1.5 秒遅らせる（読み込み中の表示を撮る）
import type { LiffProfile, LiffSdk } from '../sdk';
import { routes as affiliate } from './fixtures/affiliate';
import { routes as core } from './fixtures/core';
import { routes as event } from './fixtures/event';
import { routes as form } from './fixtures/form';
import { routes as salon } from './fixtures/salon';
import { routes as webinar } from './fixtures/webinar';
import type { MockRequest, MockRoute, MockScenario } from './types';

const ROUTES: MockRoute[] = [...core, ...form, ...salon, ...event, ...webinar, ...affiliate];

export const MOCK_PROFILE: LiffProfile = {
  userId: 'U00000000000000000000000000mock1',
  displayName: '試験 利用者',
};

function base64url(value: string): string {
  // btoa は Latin1 しか受けないので、UTF-8 のバイト列にしてから
  const bytes = new TextEncoder().encode(value);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 形だけの ID トークン（署名は無い）。exp は 1 時間後なので、古いトークンとしては扱われない */
export function mockIdToken(now: number = Date.now()): string {
  const header = base64url(JSON.stringify({ alg: 'none', typ: 'JWT' }));
  const payload = base64url(JSON.stringify({ sub: MOCK_PROFILE.userId, name: MOCK_PROFILE.displayName, exp: Math.floor(now / 1000) + 3600 }));
  return `${header}.${payload}.mock`;
}

export function parseScenario(raw: string): MockScenario {
  const flags = new Set(raw.split(',').map((s) => s.trim()).filter(Boolean));
  return { flags, has: (flag) => flags.has(flag) };
}

export function createMockLiff(scenario: MockScenario): LiffSdk {
  let friendshipChecks = 0;
  return {
    init: async () => {},
    isLoggedIn: () => true,
    login: () => console.info('[liff mock] login'),
    logout: () => console.info('[liff mock] logout'),
    getProfile: async () => ({ ...MOCK_PROFILE }),
    getIDToken: () => mockIdToken(),
    getAccessToken: () => 'mock-access-token',
    getFriendship: async () => {
      friendshipChecks += 1;
      return { friendFlag: !(scenario.has('stranger') && friendshipChecks === 1) };
    },
    isInClient: () => !scenario.has('browser'),
    closeWindow: () => console.info('[liff mock] closeWindow'),
    openWindow: ({ url, external }) => {
      console.info('[liff mock] openWindow', url, external);
      window.open(url, '_blank', 'noopener');
    },
  };
}

async function readBody(init: RequestInit | undefined): Promise<unknown> {
  if (typeof init?.body !== 'string') return null;
  try {
    return JSON.parse(init.body);
  } catch {
    return null;
  }
}

/** 偽の fetch。ROUTES に当たらない要求は本物の fetch に渡す */
export function createMockFetch(scenario: MockScenario, realFetch: typeof fetch, routes: MockRoute[] = ROUTES): typeof fetch {
  return async (input, init) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(href, window.location.href);
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const route = url.origin === window.location.origin ? routes.find((r) => r.method === method && r.path.test(url.pathname)) : undefined;
    if (!route) return realFetch(input, init);
    if (scenario.has('slow')) await new Promise((resolve) => setTimeout(resolve, 1500));
    const req: MockRequest = { method, url, body: await readBody(init), headers: new Headers(init?.headers), scenario };
    const reply = scenario.has('fail') && !route.neverFail ? { status: 500, body: { success: false, error: 'Internal server error' } } : await route.handle(req);
    console.info('[liff mock]', method, url.pathname, reply.status ?? 200);
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { 'Content-Type': 'application/json' } });
  };
}

export function installLiffMock(raw: string, _params: URLSearchParams): void {
  const scenario = parseScenario(raw);
  window.__LIFF_MOCK__ = true;
  window.liff = createMockLiff(scenario);
  window.fetch = createMockFetch(scenario, window.fetch.bind(window));
  console.info('[liff mock] installed', [...scenario.flags].join(','));
}
