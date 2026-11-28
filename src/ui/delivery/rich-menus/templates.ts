// 新規作成で選べる初期テンプレート 7 種（キーと並びは line-harness-oss と同じ。既存の rich menu 設定が参照する）。
import { IMAGE_DIMENSIONS, type MenuSize, type Rect } from './geometry';

export interface RichMenuTemplate {
  key: string;
  label: string;
  size: MenuSize;
  description: string;
  areas: Rect[];
}

const L = IMAGE_DIMENSIONS.large;
const C = IMAGE_DIMENSIONS.compact;

function grid(dims: { width: number; height: number }, columns: number, rows: number): Rect[] {
  const out: Rect[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      const x1 = Math.round((col * dims.width) / columns);
      const x2 = Math.round(((col + 1) * dims.width) / columns);
      const y1 = Math.round((row * dims.height) / rows);
      const y2 = Math.round(((row + 1) * dims.height) / rows);
      out.push({ x: x1, y: y1, width: x2 - x1, height: y2 - y1 });
    }
  }
  return out;
}

export const TEMPLATES: readonly RichMenuTemplate[] = [
  { key: 'large-2x3', label: '2×3 の 6 ボタン', size: 'large', description: '2 行 3 列の標準のレイアウト', areas: grid(L, 3, 2) },
  { key: 'large-3x1', label: '横 3 分割', size: 'large', description: '横に並ぶ 3 つのボタン。画像の高さいっぱい', areas: grid(L, 3, 1) },
  { key: 'large-2x2', label: '2×2 の 4 ボタン', size: 'large', description: '2 行 2 列', areas: grid(L, 2, 2) },
  {
    key: 'large-1plus2',
    label: '上 1 つ、下 2 つ',
    size: 'large',
    description: '上の段に大きなボタン 1 つ、下の段に 2 つ',
    areas: [
      { x: 0, y: 0, width: L.width, height: Math.round(L.height / 2) },
      { x: 0, y: Math.round(L.height / 2), width: Math.round(L.width / 2), height: L.height - Math.round(L.height / 2) },
      { x: Math.round(L.width / 2), y: Math.round(L.height / 2), width: L.width - Math.round(L.width / 2), height: L.height - Math.round(L.height / 2) },
    ],
  },
  { key: 'large-empty', label: '空白の大きいメニュー', size: 'large', description: '領域なしで始める。編集画面で自由に足す', areas: [] },
  { key: 'compact-3x1', label: '小さいメニューの横 3 分割', size: 'compact', description: '高さの低い画像を横に 3 分割', areas: grid(C, 3, 1) },
  { key: 'compact-empty', label: '空白の小さいメニュー', size: 'compact', description: '高さの低い画像で、領域なしで始める', areas: [] },
];

export function findTemplate(key: string): RichMenuTemplate | undefined {
  return TEMPLATES.find((t) => t.key === key);
}

/** テンプレートの長方形から、保存の形の領域を作る。動作は空の message */
export function templateToAreas(template: RichMenuTemplate) {
  return template.areas.map((a) => ({
    boundsX: a.x,
    boundsY: a.y,
    boundsWidth: a.width,
    boundsHeight: a.height,
    actionType: 'message' as const,
    actionData: { text: '' },
  }));
}
