import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from './cx';

export interface TabItem {
  id: string;
  label: ReactNode;
  /** e.g. a count shown after the label: 「配信 (12)」. */
  badge?: ReactNode;
  panel: ReactNode;
}

export interface TabsProps {
  /** Name of the tab list. Required. */
  label: string;
  tabs: TabItem[];
  /** Controlled selection. Pair with `onSelect` (e.g. to sync `?tab=`). */
  selectedId?: string;
  defaultSelectedId?: string;
  onSelect?: (id: string) => void;
  className?: string;
}

/**
 * WAI-ARIA tabs with automatic activation.
 * ← → move between tabs (wrapping), Home and End jump to the ends,
 * and only the selected tab is in the Tab order (roving tabindex).
 *
 * For filters that change the URL and reload data (「全部 / 単アカ / 複アカ」),
 * prefer links with `aria-current` over tabs.
 */
export function Tabs({ label, tabs, selectedId, defaultSelectedId, onSelect, className }: TabsProps) {
  const baseId = `tabs${useId()}`;
  const [internal, setInternal] = useState(defaultSelectedId ?? tabs[0]?.id);
  const current = selectedId ?? internal;
  const refs = useRef(new Map<string, HTMLButtonElement>());

  const select = (id: string, focus: boolean) => {
    if (selectedId === undefined) setInternal(id);
    onSelect?.(id);
    if (focus) refs.current.get(id)?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = tabs.length - 1;
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = index === last ? 0 : index + 1;
    else if (event.key === 'ArrowLeft') next = index === 0 ? last : index - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    if (next === null) return;
    event.preventDefault();
    select(tabs[next].id, true);
  };

  return (
    <div className={cx('lc-tabs', className)}>
      <div className="lc-tabs__list" role="tablist" aria-label={label}>
        {tabs.map((tab, index) => {
          const selected = tab.id === current;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                if (el) refs.current.set(tab.id, el);
                else refs.current.delete(tab.id);
              }}
              type="button"
              role="tab"
              id={`${baseId}-tab-${tab.id}`}
              aria-selected={selected}
              aria-controls={`${baseId}-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              className="lc-tabs__tab"
              onClick={() => select(tab.id, false)}
              onKeyDown={(e) => onKeyDown(e, index)}
            >
              <span className="lc-tabs__tab-label">{tab.label}</span>
              {tab.badge !== undefined && <span className="lc-tabs__badge">{tab.badge}</span>}
            </button>
          );
        })}
      </div>
      {tabs.map((tab) => (
        <div
          key={tab.id}
          role="tabpanel"
          id={`${baseId}-panel-${tab.id}`}
          aria-labelledby={`${baseId}-tab-${tab.id}`}
          className="lc-tabs__panel"
          tabIndex={0}
          hidden={tab.id !== current}
        >
          {tab.panel}
        </div>
      ))}
    </div>
  );
}
