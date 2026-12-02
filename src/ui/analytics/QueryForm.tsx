import { Link, useRouter } from '@void/react';
import type { FormEvent, ReactNode } from 'react';
import type { Href } from 'void/routes';
import { cx } from '../cx';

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
  label: string;
  children: ReactNode;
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
  count?: number;
}

export interface FilterLinksProps {
  label: string;
  param: string;
  items: FilterLinkItem[];
  current: string;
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
