import { useId, type ReactNode } from 'react';
import { DataTable, type DataTableColumn } from '../DataTable';

export interface BarDatum {
  key: string;
  label: string;
  value: number;
  note?: string;
}

export interface BarChartProps {
  title: string;
  data: BarDatum[];
  formatValue?: (value: number) => string;
  labelHeader?: string;
  valueHeader?: string;
  noteHeader?: string;
  description?: ReactNode;
}

const defaultFormat = (n: number) => new Intl.NumberFormat('ja-JP').format(n);

export function BarChart({
  title,
  data,
  formatValue = defaultFormat,
  labelHeader = '項目',
  valueHeader = '値',
  noteHeader = '補足',
  description,
}: BarChartProps) {
  const id = `bc${useId()}`;
  const max = Math.max(1, ...data.map((d) => d.value));
  const hasNote = data.some((d) => d.note);
  const columns: DataTableColumn<BarDatum>[] = [
    { key: 'label', header: labelHeader, rowHeader: true, cell: (d) => d.label },
    { key: 'value', header: valueHeader, align: 'end', cell: (d) => formatValue(d.value) },
    ...(hasNote ? [{ key: 'note', header: noteHeader, cell: (d: BarDatum) => d.note ?? '—' }] : []),
  ];
  return (
    <figure className="lc-an-chart" aria-labelledby={`${id}-title`}>
      <figcaption className="lc-an-chart__title" id={`${id}-title`}>
        {title}
      </figcaption>
      <ul className="lc-an-chart__rows" role="list">
        {data.map((d) => {
          const width = (d.value / max) * 100;
          return (
            <li key={d.key} className="lc-an-chart__row">
              <span className="lc-an-chart__label">{d.label}</span>
              <svg className="lc-an-chart__svg" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true" focusable="false">
                <rect className="lc-an-chart__track" x="0" y="0" width="100" height="10" />
                <rect className="lc-an-chart__bar" x="0" y="0" width={d.value > 0 ? Math.max(width, 0.8) : 0} height="10" />
              </svg>
              <span className="lc-an-chart__value">
                {formatValue(d.value)}
                {d.note && <span className="lc-an-chart__note">{d.note}</span>}
              </span>
            </li>
          );
        })}
      </ul>
      {description && <p className="lc-an-chart__description lc-text-muted">{description}</p>}
      <details className="lc-an-details">
        <summary className="lc-an-details__summary">数値を表で見る</summary>
        <DataTable caption={title} hideCaption columns={columns} rows={data} rowKey={(d) => d.key} dense />
      </details>
    </figure>
  );
}
