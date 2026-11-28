// リッチメニューの領域の幾何。画像のピクセル（2500×1686 か 2500×843）で数える純粋な関数だけを置く。
// マウスのドラッグとキーボードの操作は、どちらもここの関数で長方形を決める。

export type MenuSize = 'large' | 'compact';

export interface Dimensions {
  width: number;
  height: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const IMAGE_DIMENSIONS: Record<MenuSize, Dimensions> = {
  large: { width: 2500, height: 1686 },
  compact: { width: 2500, height: 843 },
};

/** 領域の最小の幅と高さ */
export const MIN_AREA = 20;
/** ほかの領域や画像の端に吸い付く距離 */
export const SNAP_DISTANCE = 12;
/** 矢印キーの 1 回の移動量と、Shift を押したときの移動量 */
export const KEY_STEP = 10;
export const KEY_STEP_LARGE = 50;
/** LINE の上限 */
export const MAX_AREAS = 20;

export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export const HANDLES: readonly Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

function finite(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/** 画像の中に収め、最小の大きさを守り、整数にする */
export function clampRect(rect: Rect, bounds: Dimensions, min = MIN_AREA): Rect {
  const width = clamp(Math.round(finite(rect.width, min)), min, bounds.width);
  const height = clamp(Math.round(finite(rect.height, min)), min, bounds.height);
  const x = clamp(Math.round(finite(rect.x, 0)), 0, bounds.width - width);
  const y = clamp(Math.round(finite(rect.y, 0)), 0, bounds.height - height);
  return { x, y, width, height };
}

export function moveRect(rect: Rect, dx: number, dy: number, bounds: Dimensions): Rect {
  return clampRect({ ...rect, x: rect.x + dx, y: rect.y + dy }, bounds);
}

/** 辺や角の取っ手を (dx, dy) だけ動かす。反対側の辺は動かさない */
export function resizeRect(rect: Rect, handle: Handle, dx: number, dy: number, bounds: Dimensions, min = MIN_AREA): Rect {
  let left = rect.x;
  let right = rect.x + rect.width;
  let top = rect.y;
  let bottom = rect.y + rect.height;
  if (handle.includes('w')) left = clamp(left + dx, 0, right - min);
  if (handle.includes('e')) right = clamp(right + dx, left + min, bounds.width);
  if (handle.includes('n')) top = clamp(top + dy, 0, bottom - min);
  if (handle.includes('s')) bottom = clamp(bottom + dy, top + min, bounds.height);
  return clampRect({ x: left, y: top, width: right - left, height: bottom - top }, bounds, min);
}

/** 値から最も近い目標までの差（threshold より近いもの）。無ければ null */
function snapShift(value: number, targets: readonly number[], threshold: number): number | null {
  let best: number | null = null;
  for (const target of targets) {
    const shift = target - value;
    if (Math.abs(shift) < threshold && (best === null || Math.abs(shift) < Math.abs(best))) best = shift;
  }
  return best;
}

/** 値に近い目標（threshold より近いもののうち最も近いもの）へ寄せる。無ければそのまま */
export function snapValue(value: number, targets: readonly number[], threshold = SNAP_DISTANCE): number {
  return value + (snapShift(value, targets, threshold) ?? 0);
}

export interface SnapTargets {
  xs: number[];
  ys: number[];
}

/** 画像の端と、ほかの領域の端 */
export function snapTargets(others: readonly Rect[], bounds: Dimensions): SnapTargets {
  const xs = [0, bounds.width];
  const ys = [0, bounds.height];
  for (const r of others) {
    xs.push(r.x, r.x + r.width);
    ys.push(r.y, r.y + r.height);
  }
  return { xs, ys };
}

/** 始まりと終わりのうち、近いほうの端を寄せたときの始まりの位置 */
function snapSpan(start: number, length: number, targets: readonly number[], threshold: number): number {
  const head = snapShift(start, targets, threshold);
  const tail = snapShift(start + length, targets, threshold);
  if (head === null && tail === null) return start;
  if (head === null) return start + tail!;
  if (tail === null) return start + head;
  return start + (Math.abs(head) <= Math.abs(tail) ? head : tail);
}

/** 動かしたあとの長方形を、近い端に吸着させる */
export function snapMovedRect(rect: Rect, targets: SnapTargets, bounds: Dimensions, threshold = SNAP_DISTANCE): Rect {
  return clampRect(
    {
      ...rect,
      x: snapSpan(rect.x, rect.width, targets.xs, threshold),
      y: snapSpan(rect.y, rect.height, targets.ys, threshold),
    },
    bounds,
  );
}

/** 大きさを変えたあとの長方形の、動かした辺だけを吸着させる */
export function snapResizedRect(
  rect: Rect,
  handle: Handle,
  targets: SnapTargets,
  bounds: Dimensions,
  threshold = SNAP_DISTANCE,
  min = MIN_AREA,
): Rect {
  let left = rect.x;
  let right = rect.x + rect.width;
  let top = rect.y;
  let bottom = rect.y + rect.height;
  if (handle.includes('w')) left = Math.min(snapValue(left, targets.xs, threshold), right - min);
  if (handle.includes('e')) right = Math.max(snapValue(right, targets.xs, threshold), left + min);
  if (handle.includes('n')) top = Math.min(snapValue(top, targets.ys, threshold), bottom - min);
  if (handle.includes('s')) bottom = Math.max(snapValue(bottom, targets.ys, threshold), top + min);
  return clampRect({ x: left, y: top, width: right - left, height: bottom - top }, bounds, min);
}

export interface Point {
  x: number;
  y: number;
}

/** ドラッグで描いた 2 点から長方形を作る。画像の外は端に切る。最小より小さければ null */
export function rectFromPoints(a: Point, b: Point, bounds: Dimensions, min = MIN_AREA): Rect | null {
  const x1 = clamp(Math.min(a.x, b.x), 0, bounds.width);
  const x2 = clamp(Math.max(a.x, b.x), 0, bounds.width);
  const y1 = clamp(Math.min(a.y, b.y), 0, bounds.height);
  const y2 = clamp(Math.max(a.y, b.y), 0, bounds.height);
  if (x2 - x1 < min || y2 - y1 < min) return null;
  return { x: Math.round(x1), y: Math.round(y1), width: Math.round(x2 - x1), height: Math.round(y2 - y1) };
}

/** 「領域を追加」で足す長方形。すでにある数だけ斜めにずらす */
export function defaultRect(existingCount: number, bounds: Dimensions): Rect {
  const offset = (existingCount % 10) * 50;
  return clampRect({ x: offset, y: offset, width: 500, height: Math.min(400, bounds.height) }, bounds);
}

export function areaName(index: number): string {
  return `領域 ${index + 1}`;
}

/** 画面の読み上げ用の文。例「領域 2：x 0, y 843, 幅 1250, 高さ 843」 */
export function describeRect(index: number, rect: Rect): string {
  return `${areaName(index)}：x ${rect.x}, y ${rect.y}, 幅 ${rect.width}, 高さ ${rect.height}`;
}

export type RectField = 'x' | 'y' | 'width' | 'height';

/** 数値の欄から 1 つの値を変える */
export function setRectField(rect: Rect, field: RectField, value: number, bounds: Dimensions): Rect {
  return clampRect({ ...rect, [field]: value }, bounds);
}
