// UI テストの小さな道具。react-dom/server で HTML にして DOM として読む（ssr）か、
// happy-dom の上に実際に描いて操作する（mount）。
import './happy';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';

/** Server-render and parse into a detached document (needs a DOM environment). */
export function ssr(element: ReactElement): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = renderToString(element);
  return host;
}

export interface Mounted {
  container: HTMLElement;
  rerender: (element: ReactElement) => void;
  unmount: () => void;
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Render into document.body with React's client renderer. */
export function mount(element: ReactElement): Mounted {
  const container = document.createElement('div');
  document.body.appendChild(container);
  let root: Root;
  act(() => {
    root = createRoot(container);
    root.render(element);
  });
  return {
    container,
    rerender: (next) => act(() => root.render(next)),
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

export function key(target: Element, keyName: string, init: KeyboardEventInit = {}): void {
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: keyName, bubbles: true, cancelable: true, ...init }));
  });
}

export function click(target: Element): void {
  act(() => {
    (target as HTMLElement).click();
  });
}

/** Run pending requestAnimationFrame callbacks. */
export async function flushFrames(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 32));
  });
}

/** Text of the elements an aria-describedby (or similar id list) points to. */
export function describedText(root: ParentNode, el: Element, attr = 'aria-describedby'): string[] {
  const ids = (el.getAttribute(attr) ?? '').split(/\s+/).filter(Boolean);
  return ids.map((id) => root.querySelector(`[id="${id}"]`)?.textContent ?? `(missing #${id})`);
}
