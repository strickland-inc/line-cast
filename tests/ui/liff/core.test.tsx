// LIFF の入口の土台: URL の読み方、起動（ログインとやり直し）、友だち追加の流れ、友だちの関門、
// `?page=book`、開発用の偽物、head（SDK の読み込み）。
import '../happy';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

vi.mock('../../../src/ui/liff/nav', () => ({ navigateTo: vi.fn() }));

import BookingPage from '../../../src/ui/liff/booking/BookingPage';
import { buildMonth, formatDateJa } from '../../../src/ui/liff/booking/calendar';
import { liffEntryHead } from '../../../src/ui/liff/entry.server';
import { FriendGate, gateLinkBody, LinkFlow } from '../../../src/ui/liff/flows';
import { createMockFetch, mockIdToken, parseScenario } from '../../../src/ui/liff/mock';
import { navigateTo } from '../../../src/ui/liff/nav';
import {
  detectLiffId,
  isIdTokenStale,
  liffIdFromUrl,
  redirectWithIdToken,
  reloginAllowed,
  resolvePage,
  safeRedirectTarget,
} from '../../../src/ui/liff/params';
import { LIFF_SDK_URL, type LiffSdk } from '../../../src/ui/liff/sdk';
import { bootLiff, forceReloginForStaleToken, type LiffSession } from '../../../src/ui/liff/session';
import { click, mount, type Mounted } from '../dom';

const PROFILE = { userId: 'Utest0001', displayName: '試験 利用者' };

function token(expSeconds: number): string {
  const enc = (v: object) => btoa(JSON.stringify(v)).replace(/=+$/, '');
  return `${enc({ alg: 'none' })}.${enc({ sub: PROFILE.userId, exp: expSeconds })}.x`;
}

function fakeLiff(overrides: Partial<LiffSdk> = {}): LiffSdk {
  return {
    init: vi.fn(async () => {}),
    isLoggedIn: () => true,
    login: vi.fn(),
    logout: vi.fn(),
    getProfile: async () => ({ ...PROFILE }),
    getIDToken: () => token(Math.floor(Date.now() / 1000) + 3600),
    getAccessToken: () => 'access-token',
    getFriendship: async () => ({ friendFlag: true }),
    isInClient: () => true,
    closeWindow: vi.fn(),
    openWindow: vi.fn(),
    ...overrides,
  };
}

function session(liff: LiffSdk, search = '', extra: Partial<LiffSession> = {}): LiffSession {
  return { liff, liffId: '1234567890-abcdefgh', botBasicId: '@test-oa', page: 'link', params: new URLSearchParams(search), calendarConnectionId: '', ...extra };
}

interface Call {
  method: string;
  path: string;
  body: unknown;
}

/** fetch を差し替え、呼ばれた中身を残す。応答は path ごとに決める */
function stubFetch(reply: (call: Call) => { status?: number; body: unknown } = () => ({ body: { success: true, data: {} } })): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const call: Call = {
      method: (init?.method ?? 'GET').toUpperCase(),
      path: input,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
    };
    calls.push(call);
    const r = reply(call);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'Content-Type': 'application/json' } });
  });
  return calls;
}

async function settle(times = 6): Promise<void> {
  for (let i = 0; i < times; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

let mounted: Mounted | null = null;
beforeEach(() => {
  vi.mocked(navigateTo).mockClear();
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.unstubAllGlobals();
});

describe('URL の読み方', () => {
  it('?page= で画面を選び、知らない値と無いときは友だち追加の流れにする', () => {
    expect(resolvePage('/', new URLSearchParams('page=salon-book'))).toBe('salon-book');
    expect(resolvePage('/', new URLSearchParams('page=event-me'))).toBe('event-me');
    expect(resolvePage('/', new URLSearchParams('page=unknown'))).toBe('link');
    expect(resolvePage('/', new URLSearchParams(''))).toBe('link');
    expect(resolvePage('/book', new URLSearchParams('page=form'))).toBe('book');
  });

  it('?liffId= を優先し、無ければ既定の LIFF ID（LIFF_URL から取り出す）', () => {
    expect(liffIdFromUrl('https://liff.line.me/1234-abcd')).toBe('1234-abcd');
    expect(liffIdFromUrl('https://liff.line.me/1234-abcd?x=1')).toBe('1234-abcd');
    expect(detectLiffId(new URLSearchParams('liffId=9-z'), '1-a')).toBe('9-z');
    expect(detectLiffId(new URLSearchParams(''), '1-a')).toBe('1-a');
  });

  it('redirect は javascript: や // を拒み、http(s)・line://・ルート相対は通す', () => {
    expect(safeRedirectTarget('javascript:alert(1)')).toBeNull();
    expect(safeRedirectTarget('data:text/html,x')).toBeNull();
    expect(safeRedirectTarget('//evil.example')).toBeNull();
    expect(safeRedirectTarget('/\\evil.example')).toBeNull();
    expect(safeRedirectTarget('https://lp.example/a\nb')).toBeNull();
    expect(safeRedirectTarget('relative/path')).toBeNull();
    expect(safeRedirectTarget('https://lp.example/a')).toBe('https://lp.example/a');
    expect(safeRedirectTarget('line://ti/p/@x')).toBe('line://ti/p/@x');
    expect(safeRedirectTarget('/t/abc')).toBe('/t/abc');
  });

  it('この Worker の計測リンクへ戻すときだけ lt= を足す。別のホストにはトークンを渡さない', () => {
    const o = 'https://w.example';
    expect(redirectWithIdToken('https://w.example/t/abc', 'TOK', o)).toBe('https://w.example/t/abc?lt=TOK');
    expect(redirectWithIdToken('https://w.example/t/abc?x=1', 'a b', o)).toBe('https://w.example/t/abc?x=1&lt=a%20b');
    expect(redirectWithIdToken('/t/abc', 'TOK', o)).toBe('/t/abc?lt=TOK');
    expect(redirectWithIdToken('https://lp.example/', 'TOK', o)).toBe('https://lp.example/');
    expect(redirectWithIdToken('https://evil.example/t/abc', 'TOK', o)).toBe('https://evil.example/t/abc');
    expect(redirectWithIdToken('https://w.example/other', 'TOK', o)).toBe('https://w.example/other');
    expect(redirectWithIdToken('line://ti/p/@x', 'TOK', o)).toBe('line://ti/p/@x');
  });

  it('ID トークンは exp まで 60 秒を切ったら古いとみなす', () => {
    const now = 1_800_000_000_000;
    expect(isIdTokenStale(null, now)).toBe(true);
    expect(isIdTokenStale('broken', now)).toBe(true);
    expect(isIdTokenStale(token(now / 1000 + 59), now)).toBe(true);
    expect(isIdTokenStale(token(now / 1000 + 120), now)).toBe(false);
    expect(reloginAllowed(now - 59_000, now)).toBe(false);
    expect(reloginAllowed(now - 60_000, now)).toBe(true);
  });
});

function loc(href: string) {
  const u = new URL(href);
  return { href, pathname: u.pathname, search: u.search };
}

describe('起動', () => {
  it('query は liff.init のあとで読む（LINE は liff.state に包んで渡し、init が元の URL に戻すため）', async () => {
    stubFetch();
    let current = loc('https://w.example/?liff.state=%3Fpage%3Dbook');
    const liff = fakeLiff({
      init: vi.fn(async () => {
        current = loc('https://w.example/?page=salon-book&ref=r1');
      }),
    });
    const result = await bootLiff({ liff, liffId: '1-a', calendarConnectionId: '', location: () => current });
    expect(result.kind === 'ready' && result.session.page).toBe('salon-book');
    expect(result.kind === 'ready' && result.session.params.get('ref')).toBe('r1');
  });

  it('ログインしていなければ、今の URL へ戻す LINE ログインへ移る', async () => {
    const liff = fakeLiff({ isLoggedIn: () => false });
    const calls = stubFetch();
    const result = await bootLiff({ liff, liffId: '1-a', calendarConnectionId: '', location: () => loc('https://w.example/?ref=x') });
    expect(result.kind).toBe('redirecting');
    expect(liff.init).toHaveBeenCalledWith({ liffId: '1-a' });
    expect(liff.login).toHaveBeenCalledWith({ redirectUri: 'https://w.example/?ref=x' });
    expect(calls).toHaveLength(0);
  });

  it('LINE アプリの外で古いトークンなら logout してログインし直す。アプリの中ではしない', () => {
    const stale = () => token(Math.floor(Date.now() / 1000) - 10);
    const outside = fakeLiff({ isInClient: () => false, getIDToken: stale });
    expect(forceReloginForStaleToken(outside, 'https://w.example/')).toBe(true);
    expect(outside.logout).toHaveBeenCalled();
    expect(outside.login).toHaveBeenCalledWith({ redirectUri: 'https://w.example/' });
    const inside = fakeLiff({ getIDToken: stale });
    expect(forceReloginForStaleToken(inside, 'https://w.example/')).toBe(false);
  });

  it('config から bot の basicId を取る。取れなくても止めない', async () => {
    const calls = stubFetch(() => ({ body: { success: true, data: { botBasicId: '@abc' } } }));
    const ok = await bootLiff({ liff: fakeLiff(), liffId: '1-a', calendarConnectionId: 'cal-1', location: () => loc('https://w.example/?page=form&id=f1') });
    expect(calls[0]?.path).toBe('/api/liff/config?liffId=1-a');
    expect(ok.kind === 'ready' && ok.session.botBasicId).toBe('@abc');
    expect(ok.kind === 'ready' && ok.session.page).toBe('form');
    stubFetch(() => ({ status: 500, body: { success: false, error: 'x' } }));
    const fallback = await bootLiff({ liff: fakeLiff(), liffId: '1-a', calendarConnectionId: '', location: () => loc('https://w.example/') });
    expect(fallback.kind === 'ready' && fallback.session.botBasicId).toBe('');
  });
});

describe('友だち追加の流れ（?page= 無し）', () => {
  it('友だちなら link と流入の計測をして完了の画面にし、2 秒後にトークへ移る', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    const calls = stubFetch((c) => ({ body: { success: true, data: c.path === '/api/liff/link' ? { userId: 'user-1' } : null } }));
    mounted = mount(<LinkFlow session={session(fakeLiff(), 'ref=lp-1&ig=ig1')} />);
    await settle();
    const link = calls.find((c) => c.path === '/api/liff/link');
    expect(link?.body).toMatchObject({ displayName: PROFILE.displayName, ref: 'lp-1', ig: 'ig1', iga: '', igan: '' });
    expect(calls.find((c) => c.path === '/api/affiliates/click')?.body).toMatchObject({ code: 'lp-1' });
    expect(mounted.container.querySelector('h1')?.textContent).toBe('登録完了');
    expect(mounted.container.textContent).toContain('lp-1');
    await act(async () => {
      vi.advanceTimersByTime(2100);
    });
    expect(navigateTo).toHaveBeenCalledWith('https://line.me/R/oaMessage/@test-oa/');
    vi.useRealTimers();
  });

  it('友だちで ?form= があれば、フォームの案内を送ってから完了にする', async () => {
    const calls = stubFetch();
    mounted = mount(<LinkFlow session={session(fakeLiff(), 'form=form-1&gate=g&xh=h')} />);
    await settle();
    const sent = calls.find((c) => c.path === '/api/liff/send-form-link');
    expect(sent?.body).toMatchObject({ lineUserId: PROFILE.userId, formId: 'form-1', gate: 'g', xh: 'h', ref: '' });
  });

  it('友だちでなければ追加のボタンを出し、戻ってきたら link をやり直して完了にする', async () => {
    let checks = 0;
    const liff = fakeLiff({ getFriendship: async () => ({ friendFlag: ++checks > 1 }) });
    const calls = stubFetch();
    mounted = mount(<LinkFlow session={session(liff, 'crossAccountToken=v1.tok&form=f-2')} />);
    await settle();
    const add = mounted.container.querySelector<HTMLAnchorElement>('a.lc-button');
    expect(add?.getAttribute('href')).toBe('https://line.me/R/ti/p/@test-oa');
    expect(mounted.container.querySelector('h1')?.textContent).toBe('友だち追加のお願い');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await settle();
    const links = calls.filter((c) => c.path === '/api/liff/link');
    expect(links).toHaveLength(2);
    expect(links[1]?.body).toMatchObject({ crossAccountToken: 'v1.tok' });
    expect(calls.filter((c) => c.path === '/api/liff/send-form-link')).toHaveLength(1);
    expect(mounted.container.querySelector('h1')?.textContent).toBe('登録完了');
    // もう一度戻ってきても二重に送らない
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await settle();
    expect(calls.filter((c) => c.path === '/api/liff/send-form-link')).toHaveLength(1);
  });

  it('?redirect= なら結び付けを待って移る。この Worker の計測リンクには lt= を付ける。別のホストと危ない URL にはトークンを渡さない', async () => {
    stubFetch();
    const liff = fakeLiff();
    const idToken = liff.getIDToken()!;
    mounted = mount(<LinkFlow session={session(liff, `redirect=${encodeURIComponent('/t/abc')}`)} />);
    await settle();
    expect(navigateTo).toHaveBeenCalledWith(`/t/abc?lt=${encodeURIComponent(idToken)}`);
    mounted.unmount();
    vi.mocked(navigateTo).mockClear();
    mounted = mount(<LinkFlow session={session(fakeLiff(), `redirect=${encodeURIComponent('https://evil.example/t/abc')}`)} />);
    await settle();
    expect(navigateTo).toHaveBeenCalledWith('https://evil.example/t/abc');
    mounted.unmount();
    vi.mocked(navigateTo).mockClear();
    mounted = mount(<LinkFlow session={session(fakeLiff(), 'redirect=javascript:alert(1)')} />);
    await settle();
    expect(navigateTo).not.toHaveBeenCalled();
    expect(mounted.container.querySelector('h1')?.textContent).toBe('登録完了');
  });

  it('LIFF が失敗したらエラーを読み上げる', async () => {
    stubFetch();
    mounted = mount(<LinkFlow session={session(fakeLiff({ getProfile: async () => Promise.reject(new Error('プロフィールを取れませんでした')) }))} />);
    await settle();
    expect(mounted.container.querySelector('[role=alert]')?.textContent).toContain('プロフィールを取れませんでした');
    expect(mounted.container.querySelectorAll('h1')).toHaveLength(1);
  });
});

describe('友だちの関門', () => {
  it('画面ごとに link へ送る項目が違う', () => {
    const params = new URLSearchParams('ref=r&ig=i&iga=a&igan=n&crossAccountToken=t');
    const input = { idToken: 'id', profile: PROFILE, params, existingUuid: null };
    expect(gateLinkBody('webinar', input)).toEqual({ idToken: 'id', displayName: PROFILE.displayName, existingUuid: null, ref: 'r' });
    expect(gateLinkBody('salon', input)).toMatchObject({ ig: 'i', iga: 'a', igan: 'n' });
    expect(gateLinkBody('salon', input)).not.toHaveProperty('crossAccountToken');
    expect(gateLinkBody('affiliate', input)).toMatchObject({ crossAccountToken: 't' });
  });

  it('友だちなら中身を描き、ID トークンなどを渡す。サロンだけ流入を数える', async () => {
    const calls = stubFetch();
    mounted = mount(
      <FriendGate session={session(fakeLiff(), 'ref=r1')} kind="salon">
        {(ctx) => <p id="inner">{ctx.lineUserId}</p>}
      </FriendGate>,
    );
    await settle();
    expect(mounted.container.querySelector('#inner')?.textContent).toBe(PROFILE.userId);
    expect(calls.some((c) => c.path === '/api/affiliates/click')).toBe(true);
  });

  it('友だちでなければ追加の画面にし、中身を描かない', async () => {
    stubFetch();
    mounted = mount(
      <FriendGate session={session(fakeLiff({ getFriendship: async () => ({ friendFlag: false }) }))} kind="event">
        {() => <p id="inner">x</p>}
      </FriendGate>,
    );
    await settle();
    expect(mounted.container.querySelector('#inner')).toBeNull();
    expect(mounted.container.querySelector('h1')?.textContent).toBe('友だち追加のお願い');
  });

  it('アフィリエイトはアクセストークンが無ければエラーにする', async () => {
    stubFetch();
    mounted = mount(
      <FriendGate session={session(fakeLiff({ getAccessToken: () => null }))} kind="affiliate">
        {() => <p id="inner">x</p>}
      </FriendGate>,
    );
    await settle();
    expect(mounted.container.querySelector('[role=alert]')?.textContent).toContain('LINE 認証情報の取得に失敗しました');
  });
});

describe('?page=book', () => {
  it('月を週の行にし、過ぎた日と今日を印す', () => {
    // 2026 年 12 月 1 日は火曜。日・月の 2 つが空く
    const weeks = buildMonth(2026, 11, new Date(2026, 11, 15));
    expect(weeks[0]?.slice(0, 3).map((d) => d?.day ?? null)).toEqual([null, null, 1]);
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    const days = weeks.flat().filter((d) => d !== null);
    expect(days).toHaveLength(31);
    expect(days.find((d) => d.day === 14)?.past).toBe(true);
    expect(days.find((d) => d.day === 15)).toMatchObject({ today: true, past: false });
    expect(formatDateJa('2026-11-26')).toBe('2026年11月26日(木)');
  });

  it('日付と枠を選んで予約を送る。本文は title、接続 ID、lh_uuid の friendId', async () => {
    const calls = stubFetch((c) => {
      if (c.path.startsWith('/api/integrations/google-calendar/slots')) {
        return { body: { success: true, data: [{ startAt: '2099-01-01T10:00:00+09:00', endAt: '2099-01-01T11:00:00+09:00', available: true }] } };
      }
      if (c.path === '/api/liff/link') return { body: { success: true, data: { userId: 'user-9' } } };
      return { status: 201, body: { success: true, data: {} } };
    });
    const liff = fakeLiff();
    mounted = mount(<BookingPage session={session(liff, 'page=book', { page: 'book', calendarConnectionId: 'cal-1' })} />);
    await settle();
    expect(mounted.container.querySelector('h1')?.textContent).toBe('予約');
    click(mounted.container.querySelector('button[aria-current=date]') ?? mounted.container.querySelector('.lc-book-cal__day:not(:disabled)')!);
    await settle();
    expect(calls.find((c) => c.path.startsWith('/api/integrations/google-calendar/slots'))?.path).toContain('connectionId=cal-1');
    click(mounted.container.querySelector('.lc-book-slot')!);
    await settle();
    const confirm = [...mounted.container.querySelectorAll('button')].find((b) => b.textContent?.includes('予約を確定する'))!;
    click(confirm);
    await settle();
    expect(calls.find((c) => c.path === '/api/integrations/google-calendar/book')?.body).toEqual({
      title: `${PROFILE.displayName}様 予約`,
      startAt: '2099-01-01T10:00:00+09:00',
      endAt: '2099-01-01T11:00:00+09:00',
      connectionId: 'cal-1',
      friendId: 'user-9',
    });
    expect(mounted.container.querySelector('h1')?.textContent).toBe('予約が完了しました');
    click([...mounted.container.querySelectorAll('button')].find((b) => b.textContent?.includes('閉じる'))!);
    expect(liff.closeWindow).toHaveBeenCalled();
  });

  it('空き枠が読めなければ、やり直しのボタン付きで失敗を出す', async () => {
    stubFetch((c) => (c.path.startsWith('/api/integrations') ? { status: 401, body: { success: false, error: 'Unauthorized' } } : { body: { success: true, data: {} } }));
    mounted = mount(<BookingPage session={session(fakeLiff(), '', { page: 'book' })} />);
    await settle();
    click(mounted.container.querySelector('.lc-book-cal__day:not(:disabled)')!);
    await settle();
    expect(mounted.container.querySelector('[role=alert]')?.textContent).toContain('空き状況を読み込めませんでした');
  });
});

describe('開発用の偽物と head', () => {
  it('偽の fetch は登録した API だけを返し、ほかは本物へ渡す', async () => {
    const real = vi.fn(async () => new Response('real'));
    const fetcher = createMockFetch(parseScenario('1'), real as unknown as typeof fetch);
    const config = await fetcher('/api/liff/config?liffId=x');
    expect(((await config.json()) as { data: { botBasicId: string } }).data.botBasicId).toBe('@mock-oa');
    await fetcher('/api/other');
    expect(real).toHaveBeenCalledTimes(1);
    const failing = createMockFetch(parseScenario('fail'), real as unknown as typeof fetch);
    expect((await failing('/api/integrations/google-calendar/slots?date=2026-12-01')).status).toBe(500);
    expect((await failing('/api/liff/config?liffId=x')).status).toBe(200);
    expect(isIdTokenStale(mockIdToken())).toBe(false);
  });

  it('LIFF SDK は版を固定した URL で読む。偽物で描くときは読まない', () => {
    const base = { defaultLiffId: '1-a', calendarConnectionId: '', page: 'form' as const };
    expect(LIFF_SDK_URL).toBe('https://static.line-scdn.net/liff/edge/versions/2.32.0/sdk.js');
    expect(liffEntryHead({ ...base, devMock: null }).script).toEqual([{ src: LIFF_SDK_URL, charset: 'utf-8' }]);
    expect(liffEntryHead({ ...base, devMock: '1' }).script).toEqual([]);
    expect(liffEntryHead({ ...base, devMock: null }).title).toBe('フォーム');
    // 拡大を止める viewport（user-scalable=no）は入れない
    expect(liffEntryHead({ ...base, devMock: null }).meta.find((m) => m.name === 'viewport')?.content).not.toContain('user-scalable');
  });
});
