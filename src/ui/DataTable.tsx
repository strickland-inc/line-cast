import { Link } from '@void/react';
import { useId, type ReactNode } from 'react';
import type { Href } from 'void/routes';
import { cx } from './cx';
import { Icon } from './Icon';
import { VisuallyHidden } from './VisuallyHidden';

export type SortDirection = 'ascending' | 'descending';

export interface SortState {
  key: string;
  direction: SortDirection;
}

export interface DataTableColumn<Row> {
  key: string;
  header: ReactNode;
  cell?: (row: Row) => ReactNode;
  sortable?: boolean;
  align?: 'start' | 'end' | 'center';
  width?: string;
  rowHeader?: boolean;
}

export interface DataTableProps<Row> {
  caption: ReactNode;
  hideCaption?: boolean;
  columns: DataTableColumn<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
  sort?: SortState;
  sortHref?: (key: string, direction: SortDirection) => Href;
  onSortChange?: (sort: SortState) => void;
  empty?: ReactNode;
  dense?: boolean;
  rowClassName?: (row: Row) => string | undefined;
  className?: string;
}

function nextDirection(sort: SortState | undefined, key: string): SortDirection {
  if (sort?.key === key && sort.direction === 'ascending') return 'descending';
  return 'ascending';
}

const sortText: Record<SortDirection, string> = {
  ascending: '昇順',
  descending: '降順',
};

export function DataTable<Row>({
  caption,
  hideCaption,
  columns,
  rows,
  rowKey,
  sort,
  sortHref,
  onSortChange,
  empty = '該当するデータはありません。',
  dense,
  rowClassName,
  className,
}: DataTableProps<Row>) {
  const captionId = `t${useId()}`;
  return (
    <div
      className={cx('lc-table', dense && 'lc-table--dense', className)}
      role="region"
      aria-labelledby={captionId}
      tabIndex={0}
    >
      <table className="lc-table__table">
        <caption id={captionId} className={cx('lc-table__caption', hideCaption && 'lc-visually-hidden')}>
          {caption}
        </caption>
        <thead>
          <tr>
            {columns.map((col) => {
              const sorted = sort?.key === col.key ? sort.direction : undefined;
              const canSort = col.sortable && (sortHref || onSortChange);
              const next = nextDirection(sort, col.key);
              const icon =
                sorted === 'ascending' ? 'sort-ascending' : sorted === 'descending' ? 'sort-descending' : 'sort-none';
              const inner = (
                <>
                  <span>{col.header}</span>
                  <Icon name={icon} size={20} className="lc-table__sort-icon" />
                  <VisuallyHidden>
                    {sorted
                      ? `（${sortText[sorted]}で並べ替え中。押すと${sortText[next]}）`
                      : `（押すと${sortText[next]}で並べ替え）`}
                  </VisuallyHidden>
                </>
              );
              return (
                <th
                  key={col.key}
                  scope="col"
                  aria-sort={col.sortable ? (sorted ?? 'none') : undefined}
                  className={cx('lc-table__th', col.align && `lc-table__cell--${col.align}`)}
                  style={col.width ? { width: col.width } : undefined}
                >
                  {canSort ? (
                    sortHref ? (
                      <Link href={sortHref(col.key, next)} className="lc-table__sort" preserveScroll>
                        {inner}
                      </Link>
                    ) : (
                      <button
                        type="button"
                        className="lc-table__sort"
                        onClick={() => onSortChange?.({ key: col.key, direction: next })}
                      >
                        {inner}
                      </button>
                    )
                  ) : (
                    col.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr className="lc-table__empty">
              <td colSpan={columns.length}>{empty}</td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr key={rowKey(row)} className={rowClassName?.(row)}>
                {columns.map((col) => {
                  const content = col.cell ? col.cell(row) : String((row as Record<string, unknown>)[col.key] ?? '');
                  const cls = cx('lc-table__cell', col.align && `lc-table__cell--${col.align}`);
                  return col.rowHeader ? (
                    <th key={col.key} scope="row" className={cls}>
                      {content}
                    </th>
                  ) : (
                    <td key={col.key} className={cls}>
                      {content}
                    </td>
                  );
                })}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
