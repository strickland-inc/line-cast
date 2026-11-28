// UI テストのための DOM。vitest の environment を happy-dom にすると tests/helpers/setup.ts
// （import.meta.url を file: として読む）が壊れるので、node のまま happy-dom の window を globalThis に載せる。
// react-dom が読み込まれる前に効かせるため、tests/ui/dom.tsx の先頭で import する。
import { Window } from 'happy-dom';

const win = new Window({ url: 'http://localhost/' });
const g = globalThis as Record<string, unknown>;

const names = [
  'window',
  'document',
  'navigator',
  'Node',
  'Element',
  'HTMLElement',
  'HTMLButtonElement',
  'HTMLInputElement',
  'HTMLDialogElement',
  'HTMLFormElement',
  'HTMLAnchorElement',
  'SVGElement',
  'Text',
  'DocumentFragment',
  'Event',
  'KeyboardEvent',
  'MouseEvent',
  'PointerEvent',
  'FocusEvent',
  'InputEvent',
  'CustomEvent',
  'MutationObserver',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
] as const;

for (const name of names) {
  if (name === 'window') g.window = win;
  else if (name === 'navigator' && 'navigator' in globalThis) continue;
  else {
    const value = (win as unknown as Record<string, unknown>)[name];
    g[name] =
      typeof value === 'function' && /^[a-z]/.test(name) ? (value as (...a: unknown[]) => unknown).bind(win) : value;
  }
}
