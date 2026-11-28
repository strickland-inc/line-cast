// イベント予約の画面（?page=event・event-me）。偽の API（mock/fixtures/event.ts）を fetch に差して、表示と送る中身を確かめる
import '../happy';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { createMockFetch, parseScenario } from '../../../src/ui/liff/mock';
import { resetEventMock, routes } from '../../../src/ui/liff/mock/fixtures/event';
import type { LiffPageContext } from '../../../src/ui/liff/session';
import EventBooking, { type EventInitial } from '../../../src/ui/liff/event/EventBooking';
import { click, mount, type Mounted } from '../dom';

const ctx = { liffId: '1234-abcd', idToken: 'tok', lineUserId: 'U1', profile: { userId: 'U1', displayName: '試験' } } as unknown as LiffPageContext;

interface Call {
  method: string;
  path: string;
  headers: Headers;
  body: unknown;
}
let calls: Call[] = [];
let mounted: Mounted | null = null;

function install(flags = '1', override?: (url: URL, method: string) => Response | null) {
  calls = [];
  const mock = createMockFetch(parseScenario(flags), () => Promise.reject(new Error('real fetch')), routes);
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost/');
    const method = (init?.method ?? 'GET').toUpperCase();
    calls.push({ method, path: url.pathname + url.search, headers: new Headers(init?.headers), body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
    return override?.(url, method) ?? mock(input, init);
  });
}

async function render(initial: EventInitial) {
  await act(async () => {
    mounted = mount(<EventBooking ctx={ctx} initial={initial} />);
    await new Promise((r) => setTimeout(r, 30));
  });
}
async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
}
const text = () => mounted!.container.textContent ?? '';
const button = (label: string) => [...mounted!.container.querySelectorAll('button')].find((b) => b.textContent?.includes(label)) as HTMLButtonElement;

beforeEach(() => {
  resetEventMock();
  install();
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.unstubAllGlobals();
});

describe('イベントの詳細', () => {
  it('名前、会場、枠を出し、満員の枠は選べない。API には liffId と Bearer を付ける', async () => {
    await render({ kind: 'detail', eventId: 'ev-mock' });
    expect(mounted!.container.querySelectorAll('h1')).toHaveLength(1);
    expect(mounted!.container.querySelector('h1')!.textContent).toBe('春の相談会');
    expect(text()).toContain('試験会場 3階ホール');
    const slots = [...mounted!.container.querySelectorAll<HTMLButtonElement>('.lc-event-slot')];
    expect(slots).toHaveLength(3);
    expect(slots[0]!.textContent).toContain('残り 4');
    expect(slots[1]!.disabled).toBe(true);
    expect(slots[1]!.textContent).toContain('満員');
    expect(slots[2]!.textContent).toContain('定員なし');
    const first = calls[0]!;
    expect(first.path).toContain('/api/liff/events/ev-mock?liffId=1234-abcd');
    expect(first.headers.get('Authorization')).toBe('Bearer tok');
  });

  it('枠が無いとき、受付なしと伝える', async () => {
    install('1,empty');
    await render({ kind: 'detail', eventId: 'ev-mock' });
    expect(text()).toContain('現在予約可能な枠はありません');
  });

  it('見つからないとき、受付停止の文とやり直しを出す', async () => {
    await render({ kind: 'detail', eventId: 'ev-missing' });
    expect(text()).toContain('現在受付を停止しています');
    expect(button('もう一度読み込む')).toBeTruthy();
  });

  it('上限が 1 件で予約済みなら、枠を出さず予約済みを伝える', async () => {
    await render({ kind: 'detail', eventId: 'ev-limit' });
    expect(text()).toContain('予約済みです');
    expect(mounted!.container.querySelector('.lc-event-slot')).toBeNull();
  });

  it('予約の上限に達していると、すべての枠を選べない', async () => {
    const twoActive = ['a', 'b'].map((id) => ({ id, event_id: 'ev-approval', status: 'requested', slot_starts_at: new Date(Date.now() + 86400_000).toISOString() }));
    install('1', (url) => (url.pathname === '/api/liff/events/me' ? new Response(JSON.stringify({ items: twoActive })) : null));
    await render({ kind: 'detail', eventId: 'ev-approval' });
    expect(text()).toContain('予約上限に達しています');
    expect([...mounted!.container.querySelectorAll<HTMLButtonElement>('.lc-event-slot')].every((b) => b.disabled)).toBe(true);
  });
});

describe('予約する', () => {
  async function toConfirm(eventId: string) {
    await render({ kind: 'detail', eventId });
    click(mounted!.container.querySelector('.lc-event-slot')!);
    await settle();
  }

  it('枠を選ぶと確認が出て、送ると Idempotency-Key と slot_id と備考を POST し、確定を伝える', async () => {
    await toConfirm('ev-mock');
    expect(mounted!.container.querySelector('h1')!.textContent).toBe('予約内容の確認');
    const area = mounted!.container.querySelector('textarea')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(area), 'value')!.set!;
      setter.call(area, '車で行きます');
      area.dispatchEvent(new Event('input', { bubbles: true }));
    });
    click(button('予約をリクエスト'));
    await settle();
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.path).toContain('/api/liff/events/ev-mock/bookings?liffId=1234-abcd');
    expect(post.headers.get('Idempotency-Key')).toMatch(/[0-9a-f-]{36}/);
    expect(post.body).toEqual({ slot_id: 'slot-1', customer_note: '車で行きます' });
    expect(text()).toContain('予約が確定しました');
  });

  it('承認制のイベントは、その旨を知らせ、受付しましたと出す。備考が空なら null を送る', async () => {
    // 上限に達していない状態にするため、上限の無い ev-mock の画面を承認制の応答に差し替える
    install('1', (url, method) => {
      if (method === 'POST' && url.pathname.endsWith('/bookings')) return new Response(JSON.stringify({ id: 'x', status: 'requested' }), { status: 201 });
      return null;
    });
    await toConfirm('ev-mock');
    click(button('予約をリクエスト'));
    await settle();
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ slot_id: 'slot-1', customer_note: null });
    expect(text()).toContain('受付しました');
  });

  it('承認制のイベントの確認に、承認待ちの案内を出す', async () => {
    install('1', (url) => (url.pathname === '/api/liff/events/me' ? new Response(JSON.stringify({ items: [] })) : null));
    await toConfirm('ev-approval');
    expect(text()).toContain('このイベントは承認制です');
  });

  it('満員のエラーは、日本語で欄の近くに出し、画面は確認のまま', async () => {
    install('1', (url, method) => (method === 'POST' && url.pathname.endsWith('/bookings') ? new Response(JSON.stringify({ error: 'slot_full' }), { status: 409 }) : null));
    await toConfirm('ev-mock');
    click(button('予約をリクエスト'));
    await settle();
    expect(text()).toContain('すでに満員になりました');
    expect(mounted!.container.querySelector('h1')!.textContent).toBe('予約内容の確認');
  });

  it('再送は同じ Idempotency-Key を使う', async () => {
    let n = 0;
    install('1', (url, method) => (method === 'POST' && url.pathname.endsWith('/bookings') && n++ === 0 ? new Response(JSON.stringify({ error: 'idempotent_in_progress' }), { status: 429 }) : null));
    await toConfirm('ev-mock');
    click(button('予約をリクエスト'));
    await settle();
    expect(text()).toContain('処理中です');
    click(button('予約をリクエスト'));
    await settle();
    const keys = calls.filter((c) => c.method === 'POST').map((c) => c.headers.get('Idempotency-Key'));
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });
});

describe('予約履歴', () => {
  it('これからの予約を出し、過去のタブで切り替える。空なら空の文を出す', async () => {
    await render({ kind: 'history' });
    expect(mounted!.container.querySelector('h1')!.textContent).toBe('予約履歴');
    expect(mounted!.container.querySelectorAll('.lc-event-item')).toHaveLength(3);
    expect(calls[0]!.path).toContain('/api/liff/events/me?tab=upcoming&liffId=1234-abcd');
    click(mounted!.container.querySelectorAll<HTMLElement>('[role=tab]')[1]!);
    await settle();
    expect(calls.at(-1)!.path).toContain('tab=past');
    expect(text()).toContain('参加済');
    expect(text()).toContain('キャンセル');
  });

  it('予約が無いとき、空を伝える', async () => {
    install('1,empty');
    await render({ kind: 'history' });
    expect(text()).toContain('これからの予約はありません');
  });

  it('読み込みに失敗したら、やり直しを出す', async () => {
    install('1,fail');
    await render({ kind: 'history' });
    expect(text()).toContain('予約を読み込めませんでした');
    expect(button('もう一度読み込む')).toBeTruthy();
  });
});

describe('予約の詳細とキャンセル', () => {
  async function openBooking(label: string) {
    await render({ kind: 'history' });
    click([...mounted!.container.querySelectorAll<HTMLElement>('.lc-event-item')].find((b) => b.textContent?.includes(label))!);
    await settle();
  }

  it('確定の予約には予約者向けの案内を出し、確認を経てキャンセルを POST し、履歴へ戻って知らせる', async () => {
    await openBooking('春の相談会');
    expect(text()).toContain('入口は北側です');
    click(button('この予約をキャンセルする'));
    await settle();
    expect(document.querySelector('[role=alertdialog]')).not.toBeNull();
    expect(calls.some((c) => c.path.includes('/cancel'))).toBe(false);
    click([...document.querySelectorAll('button')].find((b) => b.textContent?.includes('キャンセルする') && b.closest('[role=alertdialog]'))!);
    await settle();
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.path).toBe('/api/liff/events/me/bk-1/cancel?liffId=1234-abcd');
    expect(mounted!.container.querySelector('h1')!.textContent).toBe('予約履歴');
    expect(text()).toContain('予約をキャンセルしました');
  });

  it('キャンセルの期限が無いイベントは、ボタンを出さず案内を出す', async () => {
    await openBooking('体験ワークショップ');
    expect(button('この予約をキャンセルする')).toBeUndefined();
    expect(text()).toContain('LINE で運営にご連絡ください');
  });

  it('キャンセルに失敗したら、理由を日本語で出す', async () => {
    install('1', (url, method) => (method === 'POST' && url.pathname.endsWith('/cancel') ? new Response(JSON.stringify({ error: 'cancel_deadline_passed' }), { status: 409 }) : null));
    await openBooking('春の相談会');
    click(button('この予約をキャンセルする'));
    await settle();
    click([...document.querySelectorAll('button')].find((b) => b.textContent?.includes('キャンセルする') && b.closest('[role=alertdialog]'))!);
    await settle();
    expect(text()).toContain('キャンセル期限を過ぎています');
  });
});
