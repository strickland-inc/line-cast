// 画面の部品を、Void の router の代わり（RouterContext）の中で描く。
import '../happy';
import { RouterContext, SharedContext } from '@void/react';
import type { ReactElement } from 'react';
import { vi } from 'vite-plus/test';
import { mount, ssr } from '../dom';

export interface FakeRouterOptions {
  path?: string;
  query?: string;
}

export function fakeRouter({ path = '/admin/test', query = '' }: FakeRouterOptions = {}) {
  const url = new URL(`${path}${query ? `?${query}` : ''}`, 'https://linecast.test');
  return {
    url,
    path,
    query: url.searchParams,
    params: {},
    visit: vi.fn(async () => undefined),
    refresh: vi.fn(async () => undefined),
    prefetch: vi.fn(async () => undefined),
    flush: vi.fn(),
    flushAll: vi.fn(),
  };
}

function wrap(element: ReactElement, router: ReturnType<typeof fakeRouter>, shared: Record<string, unknown>) {
  return (
    <RouterContext.Provider value={router as never}>
      <SharedContext.Provider value={shared}>{element}</SharedContext.Provider>
    </RouterContext.Provider>
  );
}

/** サーバーで描いた HTML を DOM として返す */
export function ssrPage(element: ReactElement, options: FakeRouterOptions & { shared?: Record<string, unknown> } = {}) {
  const router = fakeRouter(options);
  return { root: ssr(wrap(element, router, options.shared ?? {})), router };
}

/** 実際に描いて操作する */
export function mountPage(element: ReactElement, options: FakeRouterOptions & { shared?: Record<string, unknown> } = {}) {
  const router = fakeRouter(options);
  return { ...mount(wrap(element, router, options.shared ?? {})), router };
}

/** h1 の数と文字（各画面で h1 は1つ） */
export function headings(root: ParentNode): { h1: string[]; levels: number[] } {
  const all = Array.from(root.querySelectorAll('h1,h2,h3,h4,h5,h6'));
  return {
    h1: all.filter((h) => h.tagName === 'H1').map((h) => h.textContent ?? ''),
    levels: all.map((h) => Number(h.tagName.slice(1))),
  };
}

/** 見出しの順が飛んでいないか（h2 の次に h4 が来ない） */
export function headingOrderOk(levels: number[]): boolean {
  for (let i = 1; i < levels.length; i++) if (levels[i]! > levels[i - 1]! + 1) return false;
  return true;
}
