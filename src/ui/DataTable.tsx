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
  /** Cell content. Defaults to `String(row[key])`. */
  cell?: (row: Row) => ReactNode;
  sortable?: boolean;
  align?: 'start' | 'end' | 'center';
  /** CSS width such as `12rem` or `20%`. */
  width?: string;
  /** Render this column's cells as `<th scope="row">` (the row's name). */
  rowHeader?: boolean;
}

export interface DataTableProps<Row> {
  /** Table name, read out by screen readers. Required. */
  caption: ReactNode;
  /** Hide the caption visually (keep it for screen readers). */
  hideCaption?: boolean;
  columns: DataTableColumn<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
  /** Current sort, used for `aria-sort` and the sort icons. */
  sort?: SortState;
  /**
   * URL for sorting by a column, for server-side sorting through the loader
   * (preferred: the sort lives in the URL). Return the next direction's URL.
   */
  sortHref?: (key: string, direction: SortDirection) => Href;
  /** Client-side alternative to `sortHref`. */
  onSortChange?: (sort: SortState) => void;
  /** Shown in a single row when `rows` is empty. */
  empty?: ReactNode;
  dense?: boolean;
  /** Extra attributes per row (e.g. a selected state). */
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

/**
 * Data table following the DADS table: caption, column headers with
 * `scope="col"`, `aria-sort` on the sorted column, and an empty row.
 * Wide tables scroll inside a focusable region so keyboard users can scroll.
 */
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
