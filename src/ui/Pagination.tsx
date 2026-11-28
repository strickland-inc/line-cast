import { Link } from '@void/react';
import type { Href } from 'void/routes';
import { Icon } from './Icon';
import { VisuallyHidden } from './VisuallyHidden';

export interface PaginationProps {
  /** Current page, starting at 1. */
  page: number;
  totalPages: number;
  /** URL of a page. Keep filters in the query so the loader can read them. */
  hrefFor: (page: number) => Href;
  /** Name of the navigation landmark. */
  label?: string;
  /** e.g. 「1〜20件 / 全134件」, shown beside the links. */
  summary?: string;
}

type Item = { type: 'page'; page: number } | { type: 'gap'; key: string };

/** Pages to show: first, last, and two on each side of the current page. */
export function pageItems(page: number, totalPages: number): Item[] {
  const items: Item[] = [];
  const pages = new Set<number>([1, totalPages]);
  for (let p = page - 2; p <= page + 2; p++) if (p >= 1 && p <= totalPages) pages.add(p);
  const sorted = [...pages].sort((a, b) => a - b);
  sorted.forEach((p, i) => {
    if (i > 0 && p - sorted[i - 1] > 1) items.push({ type: 'gap', key: `gap-${p}` });
    items.push({ type: 'page', page: p });
  });
  return items;
}

export function Pagination({ page, totalPages, hrefFor, label = 'ページ送り', summary }: PaginationProps) {
  if (totalPages <= 1 && !summary) return null;
  const current = Math.min(Math.max(1, page), Math.max(1, totalPages));
  return (
    <nav className="lc-pagination" aria-label={label}>
      {summary && <p className="lc-pagination__summary">{summary}</p>}
      {totalPages > 1 && (
        <ul className="lc-pagination__list" role="list">
          <li>
            {current > 1 ? (
              <Link href={hrefFor(current - 1)} className="lc-pagination__step" rel="prev">
                <Icon name="chevron-left" size={20} />
                前へ
              </Link>
            ) : (
              <span className="lc-pagination__step lc-pagination__step--disabled" aria-disabled="true">
                <Icon name="chevron-left" size={20} />
                前へ
              </span>
            )}
          </li>
          {pageItems(current, totalPages).map((item) =>
            item.type === 'gap' ? (
              <li key={item.key} className="lc-pagination__gap" aria-hidden="true">
                …
              </li>
            ) : (
              <li key={item.page}>
                <Link
                  href={hrefFor(item.page)}
                  className="lc-pagination__page"
                  aria-current={item.page === current ? 'page' : false}
                >
                  <VisuallyHidden>ページ</VisuallyHidden>
                  {item.page}
                </Link>
              </li>
            ),
          )}
          <li>
            {current < totalPages ? (
              <Link href={hrefFor(current + 1)} className="lc-pagination__step" rel="next">
                次へ
                <Icon name="chevron-right" size={20} />
              </Link>
            ) : (
              <span className="lc-pagination__step lc-pagination__step--disabled" aria-disabled="true">
                次へ
                <Icon name="chevron-right" size={20} />
              </span>
            )}
          </li>
        </ul>
      )}
    </nav>
  );
}
