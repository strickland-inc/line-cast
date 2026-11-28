// アフィリエイト本人の画面（?page=affiliate）。偽の API（mock/fixtures/affiliate.ts）を fetch に差して、表示と送る中身を確かめる
import '../happy';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import AffiliatePage from '../../../src/ui/liff/affiliate/AffiliatePage';
import { createMockFetch, createMockLiff, parseScenario } from '../../../src/ui/liff/mock';
import { resetAffiliateMock, routes } from '../../../src/ui/liff/mock/fixtures/affiliate';
import type { LiffPageContext } from '../../../src/ui/liff/session';
import { click, mount, type Mounted } from '../dom';

function makeCtx(accessToken: string | null): LiffPageContext {
  const params = new URLSearchParams();
  return {
    session: { liff: createMockLiff(parseScenario('1')), liffId: '1234-abcd', botBasicId: '@mock', page: 'affiliate', params, calendarConnectionId: '' },
    liffId: '1234-abcd',
    lineUserId: 'U1',
    profile: { userId: 'U1', displayName: '試験' },
    idToken: 'id-token',
    accessToken,
  };
}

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

async function wait(ms = 30) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}
async function render(token: string | null = 'line-token') {
  await act(async () => {
    mounted = mount(<AffiliatePage ctx={makeCtx(token)} />);
    await new Promise((r) => setTimeout(r, 40));
  });
}
const root = () => mounted!.container;
const text = () => root().textContent ?? '';
const button = (label: string) => [...root().querySelectorAll('button')].find((b) => b.textContent?.includes(label)) as HTMLButtonElement;
const status = () => [...root().querySelectorAll('[role=status]')].map((el) => el.textContent ?? '').join('|');

function typeInto(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  resetAffiliateMock();
  install();
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.unstubAllGlobals();
});

describe('登録済みの画面', () => {
  it('h1 は 1 つで、残高、成果の合計、案件、リンク、履歴を出す', async () => {
    await render();
    expect(root().querySelectorAll('h1')).toHaveLength(1);
    expect(root().querySelector('h1')!.textContent).toBe('マイルと紹介');
    expect(text()).toContain('1,280');
    expect(text()).toContain('3個の LINE 公式アカウントで貯めたマイルを合算しています');
    expect(text()).toContain('参加中の案件');
    expect(text()).toContain('参加できる案件');
    expect(text()).toContain('その他のリンク');
    // クリック 42 + 120、友だち追加 9 + 31、承認 2 + 6
    const stats = [...root().querySelectorAll('.lc-aff-stats--3 dd')].map((d) => d.textContent);
    expect(stats).toEqual(['162', '40', '8']);
    expect(text()).toContain('1件 ¥3,000');
    expect(text()).toContain('報酬未設定');
    expect(text()).toContain('+50 mile');
    expect(text()).toContain('X 用');
    expect(text()).toContain('LINE アカウント登録マイル');
    expect(text()).toContain('2/3 登録済み');
    expect(text()).toContain('今、マイルを増やせます');
  });

  it('GET は query にアクセストークンを載せ、マイルは limit=20 で読む', async () => {
    await render();
    const gets = calls.filter((c) => c.method === 'GET').map((c) => c.path);
    expect(gets).toContain('/api/liff/affiliate/me?lineAccessToken=line-token');
    expect(gets).toContain('/api/liff/affiliate/offers?lineAccessToken=line-token');
    expect(gets).toContain('/api/liff/mileage/me?lineAccessToken=line-token&limit=20');
    expect(calls.every((c) => !c.headers.has('Authorization'))).toBe(true);
  });

  it('友だち追加の機会は、サーバーが返した crossAccountToken 付きの URL へのリンクにする', async () => {
    await render();
    const link = [...root().querySelectorAll('a')].find((a) => a.textContent?.includes('友だち追加する'))!;
    expect(link.getAttribute('href')).toContain('crossAccountToken=v1.mock.token');
    expect(root().querySelectorAll('a')).toHaveLength(2);
  });

  it('マイル履歴は開閉でき、取消と確定待ちは文字で示す', async () => {
    await render();
    const details = root().querySelector('details')!;
    expect(details.textContent).toContain('取消');
    expect(details.textContent).toContain('確定待ち');
    expect(details.textContent).toContain('-180 mile');
    expect(details.textContent).toContain('紹介');
  });

  it('案件もリンクも無ければ、空の文を出す', async () => {
    install('nooffers', (url) => {
      if (url.pathname !== '/api/liff/affiliate/me') return null;
      const affiliate = { id: 'a', name: '試験', code: 'c', commissionRate: 0, isActive: true, friendId: 'f' };
      return new Response(JSON.stringify({ affiliate, links: [] }), { status: 200 });
    });
    await render();
    expect(text()).toContain('現在参加できる案件はありません');
    expect(root().querySelector('#aff-available')).toBeNull();
  });

  it('案件が無くても汎用リンクがあれば、リンクを出して空の文は出さない', async () => {
    install('nooffers');
    await render();
    expect(text()).toContain('その他のリンク');
    expect(text()).not.toContain('現在参加できる案件はありません');
  });
});

describe('案件への参加とリンクの追加', () => {
  it('参加すると body にトークンを載せて POST し、参加中へ移して読み上げる', async () => {
    await render();
    click(button('この案件に参加する'));
    await wait();
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.path).toBe('/api/liff/affiliate/offers/offer-2/enroll');
    expect(post.body).toEqual({ lineAccessToken: 'line-token' });
    expect(status()).toContain('案件に参加しました');
    expect(root().querySelector('#aff-enrolled')).not.toBeNull();
    expect(document.activeElement?.id).toBe('aff-offer-offer-2');
  });

  it('参加に失敗したら、そのカードに日本語で出して押し直せる', async () => {
    install('1', (url, method) =>
      method === 'POST' && url.pathname.endsWith('/enroll') ? new Response(JSON.stringify({ success: false, error: 'Offer not found' }), { status: 404 }) : null,
    );
    await render();
    click(button('この案件に参加する'));
    await wait();
    expect(root().querySelector('[role=alert]')!.textContent).toContain('この案件は受け付けを終了しています');
    expect(button('この案件に参加する').getAttribute('aria-disabled')).not.toBe('true');
  });

  it('リンクを追加すると label と offerId を送り、フォームを閉じる', async () => {
    await render();
    click(button('この案件用のリンクを追加'));
    const input = root().querySelector<HTMLInputElement>('input')!;
    expect(root().querySelector(`label[for="${input.id}"]`)!.textContent).toContain('リンクの名前');
    typeInto(input, ' Instagram 用 ');
    click(button('リンクを発行'));
    await wait();
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.path).toBe('/api/liff/affiliate/links');
    expect(post.body).toEqual({ lineAccessToken: 'line-token', label: 'Instagram 用', offerId: 'offer-1' });
    expect(text()).toContain('Instagram 用');
    expect(root().querySelector('input')).toBeNull();
    expect(status()).toContain('紹介リンクを発行しました');
  });

  it('名前が空なら label を null で送る', async () => {
    await render();
    click(button('この案件用のリンクを追加'));
    click(button('リンクを発行'));
    await wait();
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ lineAccessToken: 'line-token', label: null, offerId: 'offer-1' });
  });

  it('発行に失敗したら、フォームを開いたままエラーを出す', async () => {
    install('1', (url, method) =>
      method === 'POST' && url.pathname === '/api/liff/affiliate/links' ? new Response(JSON.stringify({ success: false, error: 'Link limit reached (max 20)' }), { status: 400 }) : null,
    );
    await render();
    click(button('この案件用のリンクを追加'));
    click(button('リンクを発行'));
    await wait();
    expect(root().querySelector('input')).not.toBeNull();
    expect(root().querySelector('[role=alert]')!.textContent).toContain('リンクの上限（20本）に達しているため');
  });

  it('リンクが 20 本のときは追加の入口を出さず、上限を文で伝える', async () => {
    install('maxlinks');
    await render();
    expect(text()).toContain('リンクの上限（20本）に達しています');
    expect(button('この案件用のリンクを追加')).toBeUndefined();
  });
});

describe('コピー', () => {
  it('コピーできたら、文で知らせる（role=status）', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await render();
    const copy = root().querySelector('.lc-aff-link .lc-button') as HTMLButtonElement;
    expect(copy.textContent).toContain('コピー');
    click(copy);
    await wait();
    expect(writeText).toHaveBeenCalledWith('https://example.test/r/off0001');
    expect(status()).toContain('X 用の URL をコピーしました');
  });

  it('コピーできなければ、URL を選べる欄を出して理由を文で伝える', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: async () => Promise.reject(new Error('denied')) } });
    document.execCommand = () => false;
    await render();
    click(root().querySelector('.lc-aff-link .lc-button') as HTMLButtonElement);
    await wait();
    expect(status()).toContain('自動でコピーできませんでした');
    const field = root().querySelector<HTMLInputElement>('.lc-aff-copy input')!;
    expect(field.readOnly).toBe(true);
    expect(field.value).toBe('https://example.test/r/off0001');
  });
});

describe('未登録', () => {
  it('マイルを見せ、「はじめる」で register を POST して登録済みの画面へ移る', async () => {
    install('unregistered');
    await render();
    expect(root().querySelectorAll('h1')).toHaveLength(1);
    expect(text()).toContain('紹介リンクを使う');
    expect(text()).toContain('1,280');
    click(button('はじめる'));
    await wait(60);
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.path).toBe('/api/liff/affiliate/register');
    expect(post.body).toEqual({ lineAccessToken: 'line-token' });
    expect(text()).toContain('その他のリンク');
    expect(status()).toContain('登録しました');
  });

  it('登録に失敗したら、画面を替えずにボタンの上へ出して、押し直せる', async () => {
    install('unregistered', (url, method) =>
      method === 'POST' && url.pathname.endsWith('/register') ? new Response(JSON.stringify({ success: false, error: 'Internal server error' }), { status: 500 }) : null,
    );
    await render();
    click(button('はじめる'));
    await wait();
    expect(root().querySelector('[role=alert]')!.textContent).toContain('登録できませんでした');
    expect(button('もう一度登録する')).toBeDefined();
  });

  it('空の状態（empty）でも残高 0 と履歴の案内を出す', async () => {
    install('empty');
    await render();
    expect(text()).toContain('LINE やウェビナーで行動すると、ここにマイル履歴が表示されます');
    expect(text()).not.toContain('LINE アカウント登録マイル');
  });
});

describe('読み込みの失敗', () => {
  it('失敗したら日本語の説明と再読み込みを出し、押すと読み直す', async () => {
    install('fail');
    await render();
    expect(root().querySelector('h1')!.textContent).toContain('読み込めませんでした');
    expect(text()).toContain('しばらくしてから、もう一度お試しください');
    install('1');
    click(button('再読み込み'));
    await wait(60);
    expect(text()).toContain('1,280');
  });

  it('401 は、LINE を開き直すよう伝える', async () => {
    install('1', () => new Response(JSON.stringify({ success: false, error: 'Invalid LINE access token' }), { status: 401 }));
    await render();
    expect(text()).toContain('LINE のログインの有効期限が切れました');
  });

  it('案件の一覧だけ失敗しても、登録済みの画面は出す', async () => {
    install('1', (url) => (url.pathname === '/api/liff/affiliate/offers' ? new Response('{}', { status: 500 }) : null));
    await render();
    expect(text()).toContain('1,280');
    expect(text()).toContain('その他のリンク');
  });

  it('アクセストークンが無いときは、API を呼ばずにエラーを出す', async () => {
    await render(null);
    expect(calls).toHaveLength(0);
    expect(root().querySelector('h1')!.textContent).toContain('エラー');
  });
});
