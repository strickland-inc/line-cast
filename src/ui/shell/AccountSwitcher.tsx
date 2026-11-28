import { Link } from '@void/react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { Href } from 'void/routes';
import { Icon } from '../Icon';
import { VisuallyHidden } from '../VisuallyHidden';
import { accountLabel, type ShellLineAccount } from './types';

export interface AccountSwitcherProps {
  accounts: ShellLineAccount[];
  selectedId: string | null;
  /**
   * Called with the chosen account id. When omitted, the switcher posts a
   * plain form to `action` with `accountId` and `returnTo`.
   */
  onSelect?: (accountId: string) => void;
  /** Form target used when `onSelect` is not given. */
  action?: string;
  /** Sent as `returnTo` so the handler can redirect back. */
  returnTo?: string;
}

function Avatar({ account }: { account: ShellLineAccount }) {
  if (account.pictureUrl) {
    return <img className="lc-account__avatar" src={account.pictureUrl} alt="" width={36} height={36} />;
  }
  return (
    <span className="lc-account__avatar lc-account__avatar--initial" aria-hidden="true">
      {accountLabel(account).slice(0, 1)}
    </span>
  );
}

/**
 * Menu button that picks the LINE account every screen works on.
 * Keyboard: Enter, Space or ↓ opens the menu on the current account;
 * ↑ ↓ Home End move; Enter or Space chooses; Esc and Tab close.
 */
export function AccountSwitcher({ accounts, selectedId, onSelect, action, returnTo }: AccountSwitcherProps) {
  const baseId = `acct${useId()}`;
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const formRef = useRef<HTMLFormElement>(null);
  const valueRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const selected = accounts.find((a) => a.id === selectedId) ?? null;
  const selectedIndex = Math.max(
    0,
    accounts.findIndex((a) => a.id === selectedId),
  );

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [open]);

  if (accounts.length === 0) {
    return (
      <div className="lc-account lc-account--empty">
        <p className="lc-account__empty">LINE アカウントが登録されていません。</p>
        <Link href={'/admin/accounts' as Href}>LINE アカウントを登録する</Link>
      </div>
    );
  }

  const focusItem = (index: number) => {
    const last = accounts.length - 1;
    const i = index < 0 ? last : index > last ? 0 : index;
    itemRefs.current[i]?.focus();
  };

  const openMenu = (index = selectedIndex) => {
    setOpen(true);
    requestAnimationFrame(() => focusItem(index));
  };

  const close = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  };

  const choose = (account: ShellLineAccount) => {
    close(true);
    if (account.id === selectedId) return;
    if (onSelect) {
      onSelect(account.id);
      return;
    }
    if (valueRef.current && formRef.current) {
      valueRef.current.value = account.id;
      formRef.current.requestSubmit();
    }
  };

  const onButtonKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      openMenu(event.key === 'ArrowUp' ? accounts.length - 1 : selectedIndex);
    }
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = itemRefs.current.findIndex((el) => el === document.activeElement);
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        focusItem(current + 1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        focusItem(current - 1);
        break;
      case 'Home':
        event.preventDefault();
        focusItem(0);
        break;
      case 'End':
        event.preventDefault();
        focusItem(accounts.length - 1);
        break;
      case 'Escape':
        event.preventDefault();
        close(true);
        break;
      case 'Tab':
        close(false);
        break;
    }
  };

  return (
    <div className="lc-account" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="lc-account__button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? `${baseId}-menu` : undefined}
        onClick={() => (open ? close(false) : openMenu())}
        onKeyDown={onButtonKeyDown}
      >
        {selected ? <Avatar account={selected} /> : <Icon name="person" size={24} />}
        <span className="lc-account__text">
          <VisuallyHidden>LINE アカウントの切り替え。</VisuallyHidden>
          <span className="lc-account__name">{selected ? accountLabel(selected) : 'アカウントを選択'}</span>
          <span className="lc-account__sub">操作中{selected?.basicId ? ` · ${selected.basicId}` : ''}</span>
        </span>
        <Icon name="chevron-down" size={20} className="lc-account__chevron" />
      </button>
      <div className="lc-account__popup" hidden={!open}>
        <p className="lc-account__menu-heading" id={`${baseId}-heading`}>
          切り替える LINE アカウント
        </p>
        <div
          className="lc-account__menu"
          id={`${baseId}-menu`}
          role="menu"
          aria-labelledby={`${baseId}-heading`}
          onKeyDown={onMenuKeyDown}
        >
          {accounts.map((account, i) => {
            const checked = account.id === selectedId;
            return (
              <button
                key={account.id}
                ref={(el) => {
                  itemRefs.current[i] = el;
                }}
                type="button"
                role="menuitemradio"
                aria-checked={checked}
                tabIndex={-1}
                className="lc-account__item"
                onClick={() => choose(account)}
              >
                <Avatar account={account} />
                <span className="lc-account__text">
                  <span className="lc-account__name">{accountLabel(account)}</span>
                  {(account.basicId || account.isActive === false) && (
                    <span className="lc-account__sub">
                      {account.basicId}
                      {account.isActive === false && '（停止中）'}
                    </span>
                  )}
                </span>
                {checked && <Icon name="check" size={24} className="lc-account__check" />}
              </button>
            );
          })}
        </div>
      </div>
      {!onSelect && action && (
        <form ref={formRef} method="post" action={action} hidden>
          <input ref={valueRef} type="hidden" name="accountId" defaultValue={selectedId ?? ''} />
          <input type="hidden" name="returnTo" value={returnTo ?? ''} readOnly />
        </form>
      )}
    </div>
  );
}
