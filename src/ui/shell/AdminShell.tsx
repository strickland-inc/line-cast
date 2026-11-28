import { Link } from '@void/react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { Href } from 'void/routes';
import { cx } from '../cx';
import { Notification } from '../feedback';
import { Icon } from '../Icon';
import { SkipLink, VisuallyHidden } from '../VisuallyHidden';
import { AccountSwitcher } from './AccountSwitcher';
import { ADMIN_HOME, formatBadgeCount, navMatch, visibleNav } from './nav';
import { DEFAULT_SHELL_ENDPOINTS, roleLabel, type AdminShellData } from './types';

export interface AdminShellProps {
  data: AdminShellData;
  /** Current path, e.g. from `useRouter().path`. Drives `aria-current`. */
  currentPath: string;
  /** Use instead of the form post when switching accounts (tests, client state). */
  onSelectAccount?: (accountId: string) => void;
  children: ReactNode;
}

function SidebarNav({ data, currentPath, idPrefix }: { data: AdminShellData; currentPath: string; idPrefix: string }) {
  const groups = visibleNav(data.staff?.role);
  const unanswered = data.unansweredCount ?? 0;
  return (
    <nav className="lc-nav" aria-label="管理メニュー">
      {groups.map((group, gi) => {
        const labelId = `${idPrefix}-g${gi}`;
        return (
          <div className="lc-nav__group" key={group.a11yLabel}>
            {group.label ? (
              <p className="lc-nav__group-label" id={labelId}>
                {group.label}
              </p>
            ) : (
              <VisuallyHidden id={labelId}>{group.a11yLabel}</VisuallyHidden>
            )}
            <ul className="lc-nav__list" role="list" aria-labelledby={labelId}>
              {group.items.map((item) => {
                const match = navMatch(item.href, currentPath);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href as Href}
                      className={cx(
                        'lc-nav__item',
                        item.danger && 'lc-nav__item--danger',
                        match && 'lc-nav__item--current',
                      )}
                      aria-current={match === 'page' ? 'page' : match === 'section' ? 'true' : false}
                    >
                      <span className="lc-nav__label">{item.label}</span>
                      {item.badge === 'unanswered' && unanswered > 0 && (
                        <span className="lc-nav__badge">
                          {formatBadgeCount(unanswered)}
                          <VisuallyHidden>件</VisuallyHidden>
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

function StaffSummary({ data }: { data: AdminShellData }) {
  if (!data.staff) return null;
  return (
    <p className="lc-staff">
      <Icon name="person" size={24} className="lc-staff__icon" />
      <span className="lc-staff__text">
        <VisuallyHidden>ログイン中：</VisuallyHidden>
        <span className="lc-staff__name">{data.staff.name}</span>
        <span className="lc-staff__role">{roleLabel[data.staff.role]}</span>
      </span>
    </p>
  );
}

function LogoutForm({ action }: { action: string }) {
  return (
    <form method="post" action={action} className="lc-logout">
      <button type="submit" className="lc-button lc-button--tertiary lc-button--sm">
        <Icon name="logout" size={20} className="lc-button__icon" />
        <span className="lc-button__label">ログアウト</span>
      </button>
    </form>
  );
}

/**
 * Admin frame: skip link, header (product name, signed-in staff, logout),
 * the LINE account switcher and the menu in a sidebar (a drawer below 1024px),
 * and the `<main id="main">` that holds the page.
 */
export function AdminShell({ data, currentPath, onSelectAccount, children }: AdminShellProps) {
  const baseId = `shell${useId()}`;
  const drawerId = `${baseId}-drawer`;
  const endpoints = { ...DEFAULT_SHELL_ENDPOINTS, ...data.endpoints };
  const [menuOpen, setMenuOpen] = useState(false);
  const drawerRef = useRef<HTMLDialogElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const drawer = drawerRef.current;
    if (!drawer) return;
    if (menuOpen && !drawer.open) {
      if (typeof drawer.showModal === 'function') drawer.showModal();
      else drawer.setAttribute('open', '');
      drawer.querySelector<HTMLElement>('[aria-current="page"], [aria-current="true"], a, button')?.focus();
    } else if (!menuOpen && drawer.open) {
      if (typeof drawer.close === 'function') drawer.close();
      else drawer.removeAttribute('open');
      menuButtonRef.current?.focus();
    }
  }, [menuOpen]);

  // Close the drawer after navigating.
  useEffect(() => {
    setMenuOpen(false);
  }, [currentPath]);

  const switcher = (
    <AccountSwitcher
      accounts={data.accounts ?? []}
      selectedId={data.selectedAccountId ?? null}
      onSelect={onSelectAccount}
      action={endpoints.selectAccount}
      returnTo={currentPath}
    />
  );

  return (
    <div className="lc-shell">
      <SkipLink />
      <header className="lc-shell__header">
        <button
          ref={menuButtonRef}
          type="button"
          className="lc-shell__menu-button"
          aria-expanded={menuOpen}
          aria-controls={drawerId}
          onClick={() => setMenuOpen(true)}
        >
          <Icon name="menu" size={24} />
          メニュー
        </button>
        <Link href={ADMIN_HOME as Href} className="lc-shell__brand">
          LINE CAST
          <VisuallyHidden> 管理画面ホーム</VisuallyHidden>
        </Link>
        <div className="lc-shell__header-end">
          <div className="lc-shell__header-staff">
            <StaffSummary data={data} />
          </div>
          <LogoutForm action={endpoints.logout} />
        </div>
      </header>

      <aside className="lc-shell__sidebar" aria-label="アカウントとメニュー">
        <div className="lc-shell__sidebar-account">{switcher}</div>
        <SidebarNav data={data} currentPath={currentPath} idPrefix={`${baseId}-side`} />
      </aside>

      <dialog
        ref={drawerRef}
        id={drawerId}
        className="lc-drawer"
        aria-label="メニュー"
        onCancel={(event) => {
          event.preventDefault();
          setMenuOpen(false);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            setMenuOpen(false);
          }
        }}
        onClick={(event) => {
          // A click on the backdrop (outside the panel) closes the drawer.
          if (event.target === event.currentTarget) setMenuOpen(false);
        }}
      >
        <div className="lc-drawer__panel">
          <div className="lc-drawer__header">
            <span className="lc-drawer__title">LINE CAST</span>
            <button type="button" className="lc-dialog__close" onClick={() => setMenuOpen(false)}>
              <Icon name="close" size={24} />
              閉じる
            </button>
          </div>
          <div className="lc-drawer__staff">
            <StaffSummary data={data} />
            <LogoutForm action={endpoints.logout} />
          </div>
          {menuOpen && <div className="lc-shell__sidebar-account">{switcher}</div>}
          <SidebarNav data={data} currentPath={currentPath} idPrefix={`${baseId}-drawer`} />
        </div>
      </dialog>

      <div className="lc-shell__content">
        <main id="main" className="lc-shell__main">
          {data.quota && (
            <Notification
              type={data.quota.level === 'error' ? 'error' : 'warning'}
              title={data.quota.title}
              announce="none"
              className="lc-shell__quota"
              actions={
                data.quota.href ? (
                  <a href={data.quota.href} className="lc-button lc-button--secondary lc-button--sm">
                    <span className="lc-button__label">詳しく見る</span>
                  </a>
                ) : undefined
              }
            >
              <p>{data.quota.message}</p>
            </Notification>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
