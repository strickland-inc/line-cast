// フォーム画面（?page=form）。偽の fetch（mock/fixtures/form.ts）の上で、表示、API に送る中身、失敗の表示を確かめる。
import '../happy';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import FormPage from '../../../src/ui/liff/form/FormPage';
import { createMockLiff, createMockFetch, parseScenario } from '../../../src/ui/liff/mock';
import type { LiffSession } from '../../../src/ui/liff/session';
import { click, mount, type Mounted } from '../dom';

let mounted: Mounted | null = null;
const calls: Array<{ method: string; path: string; body: unknown; auth: string | null }> = [];

function session(flags = '1', query = ''): LiffSession {
  const scenario = parseScenario(flags);
  return { liff: createMockLiff(scenario), liffId: 'mock', botBasicId: '', page: 'form', params: new URLSearchParams(query), calendarConnectionId: '' };
}

beforeEach(() => {
  calls.length = 0;
  const mock = createMockFetch(parseScenario('1'), vi.fn() as unknown as typeof fetch);
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.href);
    calls.push({
      method: (init?.method ?? 'GET').toUpperCase(),
      path: url.pathname + url.search,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      auth: new Headers(init?.headers).get('Authorization'),
    });
    return mock(input, init);
  });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  window.scrollTo = () => {};
});

afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.unstubAllGlobals();
});

async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
}

async function open(formId: string | null, s = session()) {
  mounted = mount(<FormPage session={s} formId={formId} />);
  await settle();
  return mounted.container;
}

function type(el: Element, value: string) {
  act(() => {
    const input = el as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const buttonByText = (root: HTMLElement, text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.includes(text))!;

describe('FormPage', () => {
  it('renders every field type with visible labels and 必須 marks, one h1', async () => {
    const root = await open('mock-survey');
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(root.querySelector('h1')!.textContent).toBe('サービスのご案内フォーム');
    for (const sel of ['input[type=email]', 'input[type=tel]', 'input[type=number]', 'input[type=date]', 'select[name=plan]', 'input[type=radio]', 'input[type=checkbox]', 'textarea']) {
      expect(root.querySelector(sel), sel).not.toBeNull();
    }
    expect(root.querySelectorAll('.lc-field__required').length).toBeGreaterThanOrEqual(4);
    // 開いた記録と友だちの結びつけを、Bearer 付きで投げっぱなしに呼ぶ
    const opened = calls.find((c) => c.path.endsWith('/opened'))!;
    expect(opened.method).toBe('POST');
    expect(opened.auth).toMatch(/^Bearer /);
    expect(calls.some((c) => c.path === '/api/liff/link')).toBe(true);
  });

  it('shows per-field errors tied by aria-describedby and sends nothing when required fields are empty', async () => {
    const root = await open('mock-survey');
    click(buttonByText(root, '送信する'));
    await settle();
    const name = root.querySelector('input[name=name]')!;
    expect(name.getAttribute('aria-invalid')).toBe('true');
    const errorId = name.getAttribute('aria-describedby')!.split(' ').pop()!;
    expect(root.querySelector(`[id="${errorId}"]`)!.textContent).toContain('お名前 は必須項目です');
    expect(calls.some((c) => c.path.endsWith('/submit'))).toBe(false);
  });

  it('submits data and trackedLinkId from ?ref= with the ID token, then shows the completion', async () => {
    const root = await open('mock-simple', session('1', 'ref=link-1'));
    type(root.querySelector('input[name=name]')!, '試験 太郎');
    click(buttonByText(root, '送信する'));
    await settle();
    const submit = calls.find((c) => c.path === '/api/forms/mock-simple/submit')!;
    expect(submit.auth).toMatch(/^Bearer /);
    expect(submit.body).toEqual({ data: { name: '試験 太郎', email: '', tel: '' }, trackedLinkId: 'link-1' });
    expect(root.querySelector('h1')!.textContent).toBe('送信完了');
  });

  it('shows the server error near the button when submit fails', async () => {
    const root = await open('mock-reject');
    type(root.querySelector('input[name=name]')!, '試験 太郎');
    click(buttonByText(root, '送信する'));
    await settle();
    expect(root.querySelector('[role=alert]')!.textContent).toContain('このフォームは現在受付を停止しています');
    expect(root.querySelector('form')).not.toBeNull();
  });

  it('shows not found, inactive and missing id as errors with one h1', async () => {
    let root = await open('mock-notfound');
    expect(root.querySelector('[role=alert]')!.textContent).toContain('フォームが見つかりません');
    mounted!.unmount();
    root = await open('mock-inactive');
    expect(root.textContent).toContain('このフォームは現在受付を停止しています');
    mounted!.unmount();
    root = await open(null);
    expect(root.textContent).toContain('フォームIDが指定されていません');
    expect(root.querySelectorAll('h1')).toHaveLength(1);
  });

  it('two-page gate form: saves page 1 as partial, verifies the X name against X Harness, then submits', async () => {
    const root = await open('mock-gate');
    expect(calls.some((c) => c.path === '/liff-mock-x-harness/api/engagement-gates/gate-mock/repliers')).toBe(true);
    type(root.querySelector('input[name=name]')!, '試験 太郎');
    click(root.querySelector('input[name=contact][value=LINE]')!);
    click(buttonByText(root, '次へ'));
    await settle();
    expect(calls.find((c) => c.path.endsWith('/partial'))!.body).toEqual({ data: { name: '試験 太郎', contact: 'LINE' } });

    const x = root.querySelector<HTMLInputElement>('input[name=x_username]')!;
    // 確認の前に送ると止まる
    type(x, 'sample_taro');
    click(buttonByText(root, 'X Harness を受け取る'));
    await settle();
    expect(calls.some((c) => c.path.endsWith('/submit'))).toBe(false);
    expect(root.textContent).toContain('入力欄の外をタップして確認してください');

    // 入力欄を離れると verify を呼ぶ
    vi.useFakeTimers();
    act(() => {
      x.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    vi.useRealTimers();
    await settle();
    expect(calls.some((c) => c.path === '/liff-mock-x-harness/api/engagement-gates/gate-mock/verify?username=sample_taro')).toBe(true);
    expect(root.textContent).toContain('条件を達成しています');

    click(buttonByText(root, 'X Harness を受け取る'));
    await settle();
    expect(calls.find((c) => c.path.endsWith('/submit'))!.body).toEqual({ data: { name: '試験 太郎', contact: 'LINE', x_username: 'sample_taro' } });
    expect(root.querySelector('h1')!.textContent).toBe('条件を達成しました');
  });

  it('shows the fail message when the server reports webhookPassed:false', async () => {
    const root = await open('mock-gate-fail');
    type(root.querySelector('input[name=name]')!, '試験 太郎');
    click(root.querySelector('input[name=contact][value=LINE]')!);
    click(buttonByText(root, '次へ'));
    await settle();
    const x = root.querySelector<HTMLInputElement>('input[name=x_username]')!;
    vi.useFakeTimers();
    type(x, 'sample_taro');
    act(() => {
      x.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    vi.useRealTimers();
    await settle();
    click(buttonByText(root, 'X Harness を受け取る'));
    await settle();
    expect(root.querySelector('[role=alert]')!.textContent).toContain('条件を満たしていません。ポストへの反応を確認してください。');
    expect(root.querySelector('h1')!.textContent).toBe('特典の受け取りフォーム');
  });

  it('goes on to the consultation booking and books a slot', async () => {
    const root = await open('mock-consult');
    type(root.querySelector('input[name=name]')!, '試験 太郎');
    click(buttonByText(root, '送信する'));
    await settle();
    expect(calls.find((c) => c.path.includes('consultation-slots'))!.auth).toMatch(/^Bearer /);
    const slot = root.querySelector<HTMLButtonElement>('.lc-book-slot')!;
    click(slot);
    await settle();
    const book = calls.find((c) => c.path.endsWith('/consultation-book'))!;
    expect(book.body).toEqual({ startsAt: expect.stringMatching(/T10:00:00\+09:00$/) });
    expect(root.querySelector('h1')!.textContent).toBe('個別相談が確定しました');
    expect(root.querySelector('a[href="https://meet.example.com/mock-room"]')).not.toBeNull();
  });

  it('falls back to the booking calendar link when the calendar is not ready', async () => {
    const root = await open('mock-consult-nocal');
    type(root.querySelector('input[name=name]')!, '試験 太郎');
    click(buttonByText(root, '送信する'));
    await settle();
    expect(root.querySelector('a[href="https://example.com/booking"]')).not.toBeNull();
  });
});
