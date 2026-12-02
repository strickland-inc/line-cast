import { clampRect, KEY_STEP, KEY_STEP_LARGE, moveRect, type Dimensions, type Rect } from './geometry';

export interface KeyInput {
  key: string;
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
}

export type AreaCommand =
  | { type: 'update'; rect: Rect; kind: 'move' | 'resize' }
  | { type: 'delete' }
  | { type: 'deselect' };

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

export function areaKeyCommand(input: KeyInput, rect: Rect, bounds: Dimensions): AreaCommand | null {
  if (input.ctrlKey || input.metaKey) return null;
  if (input.key === 'Delete' || input.key === 'Backspace') return { type: 'delete' };
  if (input.key === 'Escape') return { type: 'deselect' };
  const arrow = ARROWS[input.key];
  if (!arrow) return null;
  const step = input.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
  const dx = arrow[0] * step;
  const dy = arrow[1] * step;
  if (input.altKey) {
    return { type: 'update', kind: 'resize', rect: clampRect({ ...rect, width: rect.width + dx, height: rect.height + dy }, bounds) };
  }
  return { type: 'update', kind: 'move', rect: moveRect(rect, dx, dy, bounds) };
}
