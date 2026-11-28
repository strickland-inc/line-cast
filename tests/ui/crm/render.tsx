// 画面の部品を、Void の router の代わり（RouterContext）と shared の中でサーバー描画して DOM にする。
import '../happy';
import { RouterContext, SharedContext } from '@void/react';
import type { ReactElement } from 'react';
import { vi } from 'vite-plus/test';
import { ssr } from '../dom';

export function ssrPage(element: ReactElement, { path = '/admin/test', shared = {} }: { path?: string; shared?: Record<string, unknown> } = {}) {
  const url = new URL(path, 'https://linecast.test');
  const router = {
    url,
    path: url.pathname,
    query: url.searchParams,
    params: {},
    visit: vi.fn(async () => undefined),
    refresh: vi.fn(async () => undefined),
    prefetch: vi.fn(async () => undefined),
    flush: vi.fn(),
    flushAll: vi.fn(),
  };
  return ssr(
    <RouterContext.Provider value={router as never}>
      <SharedContext.Provider value={shared}>{element}</SharedContext.Provider>
    </RouterContext.Provider>,
  );
}

/** h1 の数と、見出しの順が飛んでいないか */
export function headingCheck(root: ParentNode): { h1: string[]; ordered: boolean } {
  const all = Array.from(root.querySelectorAll('h1,h2,h3,h4,h5,h6'));
  const levels = all.map((h) => Number(h.tagName.slice(1)));
  let ordered = true;
  for (let i = 1; i < levels.length; i++) if (levels[i]! > levels[i - 1]! + 1) ordered = false;
  return { h1: all.filter((h) => h.tagName === 'H1').map((h) => h.textContent ?? ''), ordered };
}
