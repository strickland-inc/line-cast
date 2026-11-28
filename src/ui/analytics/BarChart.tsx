// 横棒グラフ。行ごとに「項目名・棒（SVG）・数値」を HTML で並べる。
// - 文字は HTML なので拡大しても潰れない。棒の SVG は飾り（aria-hidden）で、同じ数値を文字でも出す
// - 同じ数値を「数値を表で見る」の表でも読める（スクリーンリーダーや、表で比べたい人向け）
// - グラフの描画に外部のライブラリは使わない（数本の棒なので SVG の rect で足りる）
// - 色は analytics.css のクラス（トークンの変数）で付ける。色だけで区別しない
import { useId, type ReactNode } from 'react';
import { DataTable, type DataTableColumn } from '../DataTable';

export interface BarDatum {
  key: string;
  label: string;
  value: number;
  /** 数値の横に出す補足（「前段比 42.0%」など） */
  note?: string;
}

export interface BarChartProps {
  /** グラフの見出し（figcaption）。表の caption にも使う */
  title: string;
  data: BarDatum[];
  /** 値の表示（既定は 3桁区切り） */
  formatValue?: (value: number) => string;
  /** 表の列見出し */
  labelHeader?: string;
  valueHeader?: string;
  noteHeader?: string;
  /** グラフの下の説明 */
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
