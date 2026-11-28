import { act } from 'react';
import '../happy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import WebinarPage from '../../../src/ui/liff/webinar/WebinarPage';
import type { LiffSdk } from '../../../src/ui/liff/sdk';
import type { LiffPageContext } from '../../../src/ui/liff/session';
import { click, mount, type Mounted } from '../dom';

const now = () => Math.floor(Date.now() / 1000);
const openWindow = vi.fn();
const liff = { isInClient: () => true, openWindow } as unknown as LiffSdk;

function ctxWith(query = ''): LiffPageContext {
  return {
    session: { liff, liffId: 'L1', botBasicId: '@x', page: 'webinar', params: new URLSearchParams(query), calendarConnectionId: '' },
    liffId: 'L1',
    lineUserId: 'U1',
    profile: { userId: 'U1', displayName: 'テスト' },
    idToken: 'tok',
    accessToken: null,
  };
}

interface Call { method: string; url: string; body: unknown; auth: string | null }
let calls: Call[] = [];
let mounted: Mounted | null = null;

function stubApi(state: unknown, status = 200) {
  calls = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null, auth: new Headers(init?.headers).get('Authorization') });
    if (method === 'GET' && /\/api\/liff\/webinars\/demo(\?|$)/.test(url)) return new Response(JSON.stringify(state), { status });
    return new Response(JSON.stringify({ ok: true, success: true, data: null }), { status: 200 });
  });
}
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

beforeEach(() => { openWindow.mockClear(); });
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('WebinarPage', () => {
  it('予約メニューを出し、選んだ回を register に送って読み直す', async () => {
    const t = now() + 7200;
    stubApi({ live: false, title: '講座', nextSessionAt: t, upcoming: [t, t + 1800], registeredSessionAt: null });
    mounted = mount(<WebinarPage ctx={ctxWith()} slug="demo" />);
    await settle();
    expect(mounted.container.querySelector('h1')?.textContent).toBe('講座');
    const buttons = mounted.container.querySelectorAll<HTMLButtonElement>('.lc-wb-sessions button');
    expect(buttons).toHaveLength(2);
    click(buttons[1]!);
    await settle();
    const reg = calls.find((c) => c.method === 'POST')!;
    expect(reg.url).toBe('/api/liff/webinars/demo/register?liffId=L1');
    expect(reg.body).toEqual({ sessionStartAt: t + 1800 });
    expect(reg.auth).toBe('Bearer tok');
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(2);
  });

  it('予約の失敗を文で出す', async () => {
    const t = now() + 7200;
    stubApi({ live: false, title: '講座', nextSessionAt: t, upcoming: [t], registeredSessionAt: null });
    mounted = mount(<WebinarPage ctx={ctxWith()} slug="demo" />);
    await settle();
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 500 }));
    click(mounted.container.querySelector<HTMLButtonElement>('.lc-wb-sessions button')!);
    await settle();
    expect(mounted.container.textContent).toContain('予約できませんでした');
  });

  it('配信中でも未予約なら動画を出さず、途中参加できない旨と次の回を出す', async () => {
    const t = now() + 3600;
    stubApi({ live: true, title: '講座', offsetSeconds: 900, durationSeconds: 3600, sessionStartAt: now() - 900, playlistUrl: '', cta: null, comments: [], ctas: [], upcoming: [t], registeredSessionAt: null, registeredForThisSession: false });
    mounted = mount(<WebinarPage ctx={ctxWith()} slug="demo" />);
    await settle();
    expect(mounted.container.querySelector('video')).toBeNull();
    expect(mounted.container.textContent).toContain('途中からの参加はできません');
    expect(mounted.container.querySelectorAll('.lc-wb-sessions button')).toHaveLength(1);
  });

  it('?sessionStartAt= を GET に引き継ぐ', async () => {
    stubApi({ live: false, title: '講座', nextSessionAt: null, upcoming: [], registeredSessionAt: null });
    mounted = mount(<WebinarPage ctx={ctxWith('sessionStartAt=1234')} slug="demo" />);
    await settle();
    expect(calls[0]!.url).toBe('/api/liff/webinars/demo?sessionStartAt=1234&liffId=L1');
    expect(mounted.container.textContent).toContain('次回の開催は未定です');
  });

  it('待機ルームはカウントダウンとコメント欄を出す', async () => {
    stubApi({ live: false, waiting: true, title: '講座', nextSessionAt: now() + 300, offsetSeconds: -300, comments: [] });
    mounted = mount(<WebinarPage ctx={ctxWith()} slug="demo" />);
    await settle();
    expect(mounted.container.textContent).toContain('まもなく開始');
    expect(mounted.container.querySelector('[role=timer]')?.textContent).toMatch(/^4分|5分/);
    expect(mounted.container.querySelector('input')).not.toBeNull();
  });

  it.each([[403, '友だち追加後'], [404, '見つかりませんでした'], [500, '読み込みに失敗']])('%i の失敗を利用者の言葉で出す', async (status, text) => {
    stubApi({ error: 'x' }, status);
    mounted = mount(<WebinarPage ctx={ctxWith()} slug="demo" />);
    await settle();
    expect(mounted.container.querySelector('[role=alert]')?.textContent).toContain(text);
  });

  describe('視聴画面', () => {
    const live = (extra: object = {}) => ({
      live: true, title: '講座', offsetSeconds: 100, durationSeconds: 3600, sessionStartAt: 5000, playlistUrl: '/webinar-assets/t/demo/master.m3u8', cta: null,
      comments: [{ atSeconds: 90, authorName: 'さくら', body: 'こんにちは' }],
      ctas: [{ id: 'c1', atSeconds: 101, kind: 'url', title: '資料', body: null, buttonLabel: '受け取る', autoOpen: false, formId: null, url: 'https://example.com/a' }],
      upcoming: [], registeredSessionAt: null, registeredForThisSession: true, ...extra,
    });

    it('台本のコメントと CTA を流し、CTA の表示とクリックを記録して外部を開く', async () => {
      stubApi(live());
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance'] });
      mounted = mount(<WebinarPage ctx={ctxWith()} slug="demo" />);
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
      expect(mounted.container.textContent).toContain('こんにちは');
      const funnel = calls.find((c) => c.url.includes('/funnel-event'))!;
      expect(funnel.body).toEqual({ sessionStartAt: 5000, eventType: 'cta_impression', ctaId: 'c1', formId: null, fieldName: '' });
      click(mounted.container.querySelector<HTMLButtonElement>('.lc-wb-cta-bar button')!);
      expect(openWindow).toHaveBeenCalledWith({ url: 'https://example.com/a', external: true });
      expect(calls.find((c) => c.url.includes('/cta-click'))!.body).toEqual({ sessionStartAt: 5000, ctaId: 'c1' });
    });

    it('30 秒ごとにハートビートを送る', async () => {
      stubApi(live({ comments: [], ctas: [] }));
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance'] });
      mounted = mount(<WebinarPage ctx={ctxWith()} slug="demo" />);
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
      const hb = calls.find((c) => c.url.includes('/heartbeat'))!;
      expect(hb.body).toMatchObject({ sessionStartAt: 5000 });
      expect((hb.body as { positionSeconds: number }).positionSeconds).toBeGreaterThanOrEqual(129);
    });

    it('プレビューはハートビートと記録を送らず、速度を選べる', async () => {
      stubApi(live({ registeredForThisSession: false }));
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance'] });
      mounted = mount(<WebinarPage ctx={ctxWith('preview=1')} slug="demo" />);
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      expect(mounted.container.querySelector('video')?.hasAttribute('controls')).toBe(true);
      expect(mounted.container.querySelectorAll('[aria-pressed]')).toHaveLength(4);
      await act(async () => { await vi.advanceTimersByTimeAsync(31_000); });
      expect(calls.filter((c) => c.method === 'POST')).toEqual([]);
    });

    it('コメントを送ると現在位置つきで POST する', async () => {
      stubApi(live({ comments: [], ctas: [] }));
      mounted = mount(<WebinarPage ctx={ctxWith()} slug="demo" />);
      await settle();
      const input = mounted.container.querySelector<HTMLInputElement>('.lc-wb-composer input')!;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        setter.call(input, ' はじめまして ');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => { mounted!.container.querySelector('.lc-wb-composer form, form.lc-wb-composer')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
      const post = calls.find((c) => c.url.includes('/comments'))!;
      expect(post.body).toMatchObject({ sessionStartAt: 5000, body: 'はじめまして' });
      expect((post.body as { atSeconds: number }).atSeconds).toBeGreaterThanOrEqual(100);
      expect(mounted.container.textContent).toContain('はじめまして');
    });

    it('見逃し再生には送信欄が無く、再生の操作がある', async () => {
      stubApi(live({ replay: true, offsetSeconds: 0, comments: [], ctas: [] }));
      mounted = mount(<WebinarPage ctx={ctxWith('sessionStartAt=5000')} slug="demo" />);
      await settle();
      expect(mounted.container.querySelector('.lc-wb-composer')).toBeNull();
      expect(mounted.container.textContent).toContain('見逃し配信');
      expect(mounted.container.textContent).toMatch(/再生する|一時停止する/);
    });
  });
});
