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

export const MIN_AREA = 20;
export const SNAP_DISTANCE = 12;
export const KEY_STEP = 10;
export const KEY_STEP_LARGE = 50;
export const MAX_AREAS = 20;

export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export const HANDLES: readonly Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

function finite(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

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

function snapShift(value: number, targets: readonly number[], threshold: number): number | null {
  let best: number | null = null;
  for (const target of targets) {
    const shift = target - value;
    if (Math.abs(shift) < threshold && (best === null || Math.abs(shift) < Math.abs(best))) best = shift;
  }
  return best;
}

export function snapValue(value: number, targets: readonly number[], threshold = SNAP_DISTANCE): number {
  return value + (snapShift(value, targets, threshold) ?? 0);
}

export interface SnapTargets {
  xs: number[];
  ys: number[];
}

export function snapTargets(others: readonly Rect[], bounds: Dimensions): SnapTargets {
  const xs = [0, bounds.width];
  const ys = [0, bounds.height];
  for (const r of others) {
    xs.push(r.x, r.x + r.width);
    ys.push(r.y, r.y + r.height);
  }
  return { xs, ys };
}

function snapSpan(start: number, length: number, targets: readonly number[], threshold: number): number {
  const head = snapShift(start, targets, threshold);
  const tail = snapShift(start + length, targets, threshold);
  if (head === null && tail === null) return start;
  if (head === null) return start + tail!;
  if (tail === null) return start + head;
  return start + (Math.abs(head) <= Math.abs(tail) ? head : tail);
}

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

export function rectFromPoints(a: Point, b: Point, bounds: Dimensions, min = MIN_AREA): Rect | null {
  const x1 = clamp(Math.min(a.x, b.x), 0, bounds.width);
  const x2 = clamp(Math.max(a.x, b.x), 0, bounds.width);
  const y1 = clamp(Math.min(a.y, b.y), 0, bounds.height);
  const y2 = clamp(Math.max(a.y, b.y), 0, bounds.height);
  if (x2 - x1 < min || y2 - y1 < min) return null;
  return { x: Math.round(x1), y: Math.round(y1), width: Math.round(x2 - x1), height: Math.round(y2 - y1) };
}

export function defaultRect(existingCount: number, bounds: Dimensions): Rect {
  const offset = (existingCount % 10) * 50;
  return clampRect({ x: offset, y: offset, width: 500, height: Math.min(400, bounds.height) }, bounds);
}

export function areaName(index: number): string {
  return `領域 ${index + 1}`;
}

export function describeRect(index: number, rect: Rect): string {
  return `${areaName(index)}：x ${rect.x}, y ${rect.y}, 幅 ${rect.width}, 高さ ${rect.height}`;
}

export type RectField = 'x' | 'y' | 'width' | 'height';

export function setRectField(rect: Rect, field: RectField, value: number, bounds: Dimensions): Rect {
  return clampRect({ ...rect, [field]: value }, bounds);
}
