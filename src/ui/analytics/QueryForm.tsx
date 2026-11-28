// 一覧の絞り込み。値は URL の query に置き、loader が読む（再読み込みや共有で同じ一覧になる）。
// - QueryForm: 検索語やチェックの GET フォーム。送ると page を消して同じパスへ移る
// - FilterLinks: 「すべて / 回答あり / 未回答」のような切り替えを、aria-current 付きのリンクで出す
import { Link, useRouter } from '@void/react';
import type { FormEvent, ReactNode } from 'react';
import type { Href } from 'void/routes';
import { cx } from '../cx';

/** 今の URL の query に `changes` を重ねた href。値が '' か null の項目は消す */
export function withQuery(path: string, current: URLSearchParams, changes: Record<string, string | null | undefined>): Href {
  const params = new URLSearchParams();
  for (const [k, v] of current) {
    if (k in changes || v === '') continue;
    params.append(k, v);
  }
  for (const [k, v] of Object.entries(changes)) {
    if (v !== undefined && v !== null && v !== '') params.set(k, v);
  }
  const qs = params.toString();
  return (qs ? `${path}?${qs}` : path) as Href;
}

export interface QueryFormProps {
  /** 検索の領域の名前（role="search" の aria-label） */
  label: string;
  children: ReactNode;
  /** 送ったときに消す query（既定は page と offset） */
  resetKeys?: string[];
  className?: string;
}

export function QueryForm({ label, children, resetKeys = ['page', 'offset'], className }: QueryFormProps) {
  const router = useRouter();
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const changes: Record<string, string | null> = {};
    for (const key of resetKeys) changes[key] = null;
    // チェックが外れた checkbox は FormData に入らないので、name を持つ欄を全部見る
    for (const el of Array.from(event.currentTarget.elements)) {
      const name = (el as HTMLInputElement).name;
      if (!name) continue;
      const values = data.getAll(name).map(String);
      changes[name] = values.length ? values[values.length - 1]!.trim() : null;
    }
    void router.visit(withQuery(router.path, router.query, changes), { preserveScroll: true });
  };
  return (
    <form role="search" aria-label={label} className={cx('lc-an-toolbar', className)} onSubmit={onSubmit}>
      {children}
    </form>
  );
}

export interface FilterLinkItem {
  value: string;
  label: ReactNode;
  /** 件数（「回答あり 12」） */
  count?: number;
}

export interface FilterLinksProps {
  /** ナビゲーションの名前 */
  label: string;
  /** query の名前 */
  param: string;
  items: FilterLinkItem[];
  /** 今の値 */
  current: string;
  /** この値のときは query から消す（既定の値） */
  defaultValue?: string;
}

export function FilterLinks({ label, param, items, current, defaultValue }: FilterLinksProps) {
  const router = useRouter();
  return (
    <nav className="lc-an-filter" aria-label={label}>
      <ul className="lc-an-filter__list" role="list">
        {items.map((item) => {
          const active = item.value === current;
          const value = item.value === defaultValue ? null : item.value;
          return (
            <li key={item.value}>
              <Link
                href={withQuery(router.path, router.query, { [param]: value, page: null, offset: null })}
                className={cx('lc-an-filter__link', active && 'lc-an-filter__link--current')}
                aria-current={active ? 'page' : false}
                preserveScroll
              >
                {item.label}
                {item.count !== undefined && <span className="lc-an-filter__count">{item.count}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
