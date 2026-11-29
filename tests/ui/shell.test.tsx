// 管理画面の枠: ランドマーク、スキップリンク、メニューの aria-current、役割での出し分け、アカウントの切り替え。
import './happy';
import { describe, expect, it, vi } from 'vite-plus/test';
import { AdminShell, adminNav, navMatch, visibleNav, type AdminShellData } from '../../src/ui';
import { click, flushFrames, key, mount, ssr } from './dom';

const data: AdminShellData = {
  staff: { name: '山田 花子', role: 'owner' },
  accounts: [
    { id: 'a1', name: 'main', displayName: 'デモ公式アカウント', basicId: '@aaa' },
    { id: 'a2', name: 'sub', displayName: 'サポート', basicId: '@bbb' },
  ],
  selectedAccountId: 'a1',
  unansweredCount: 120,
};

describe('navMatch', () => {
  it('matches an item on its own path and marks pages under it as a section', () => {
    expect(navMatch('/admin/friends', '/admin/friends/abc')).toBe('section');
    expect(navMatch('/admin/friends', '/admin/friendship')).toBeNull();
    expect(navMatch('/admin/friends', '/admin/friends?page=2')).toBe('page');
    expect(navMatch('/admin/scenarios', '/admin/scenarios/detail?id=1')).toBe('section');
    expect(navMatch('/admin/staff', '/admin/booking/staff')).toBeNull();
    expect(navMatch('/admin/booking/menus', '/admin/booking/menus/staff')).toBe('section');
    expect(navMatch('/admin/tags', '/admin/tags/')).toBe('page');
  });
});

describe('menu contents', () => {
  const labels = adminNav.flatMap((g) => g.items.map((i) => i.label));

  it('keeps the current groups and leaves out excluded features', () => {
    expect(adminNav.map((g) => g.label ?? '')).toEqual(['', '配信', '分析', '自動化', '予約', '設定']);
    for (const excluded of ['プラグインマーケット', 'アップデートニュース', 'アップデート履歴']) {
      expect(labels).not.toContain(excluded);
    }
    expect(labels).toHaveLength(30);
    expect(labels[0]).toBe('友だち管理');
    expect(labels).not.toContain('ホーム');
    adminNav.flatMap((g) => g.items).forEach((i) => expect(i.href.startsWith('/admin')).toBe(true));
  });

  it('shows スタッフ管理 only to owners and hides LINE アカウント from staff', () => {
    const forRole = (role: 'owner' | 'admin' | 'staff') => visibleNav(role).flatMap((g) => g.items.map((i) => i.label));
    expect(forRole('owner')).toEqual(expect.arrayContaining(['スタッフ管理', 'LINE アカウント']));
    expect(forRole('admin')).not.toContain('スタッフ管理');
    expect(forRole('admin')).toContain('LINE アカウント');
    expect(forRole('staff')).not.toContain('スタッフ管理');
    expect(forRole('staff')).not.toContain('LINE アカウント');
  });
});

describe('AdminShell markup', () => {
  const render = (path: string, d: AdminShellData = data) =>
    ssr(
      <AdminShell data={d} currentPath={path}>
        <h1>友だちリスト</h1>
      </AdminShell>,
    );

  it('starts with a skip link to main and has header, nav and main landmarks', () => {
    const root = render('/admin/friends');
    const focusable = root.querySelector('a, button')!;
    expect(focusable.getAttribute('href')).toBe('#main');
    expect(root.querySelector('header')).not.toBeNull();
    expect(root.querySelector('main')!.id).toBe('main');
    expect(root.querySelector('main h1')!.textContent).toBe('友だちリスト');
    const navs = root.querySelectorAll('nav[aria-label="管理メニュー"]');
    // sidebar + mobile drawer (only one is displayed at a time)
    expect(navs).toHaveLength(2);
  });

  it('shows the product name, the staff name and role, and a logout form', () => {
    const header = render('/admin').querySelector('header')!;
    expect(header.textContent).toContain('LINE CAST');
    expect(header.querySelector('a.lc-shell__brand')!.getAttribute('href')).toBe('/admin/friends');
    expect(header.textContent).toContain('山田 花子');
    expect(header.textContent).toContain('オーナー');
    const form = header.querySelector('form')!;
    expect(form.getAttribute('method')).toBe('post');
    expect(form.getAttribute('action')).toBe('/admin/logout');
    expect(form.querySelector('button[type=submit]')!.textContent).toBe('ログアウト');
  });

  it('marks the active item with aria-current=page, or true on pages under it', () => {
    const exact = render('/admin/friends').querySelector('aside nav')!;
    const current = exact.querySelectorAll('[aria-current=page]');
    expect(current).toHaveLength(1);
    expect(current[0]!.textContent).toBe('友だち管理');

    const nested = render('/admin/scenarios/detail').querySelector('aside nav')!;
    expect(nested.querySelector('[aria-current=page]')).toBeNull();
    expect(nested.querySelector('[aria-current=true]')!.textContent).toBe('シナリオ配信');
  });

  it('labels each menu group', () => {
    const nav = render('/admin').querySelector('aside nav')!;
    const lists = nav.querySelectorAll('ul');
    lists.forEach((ul) => {
      const id = ul.getAttribute('aria-labelledby')!;
      expect(nav.querySelector(`[id="${id}"]`)!.textContent).not.toBe('');
    });
  });

  it('shows the unanswered count as text, capped at 99+', () => {
    const nav = render('/admin').querySelector('aside nav')!;
    const link = [...nav.querySelectorAll('a')].find((a) => a.getAttribute('href') === '/admin/notifications')!;
    expect(link.textContent).toBe('未対応99+件');
  });

  it('hides owner-only items from staff', () => {
    const nav = render('/admin', { ...data, staff: { name: '佐藤', role: 'staff' } }).querySelector('aside nav')!;
    expect(nav.textContent).not.toContain('スタッフ管理');
    expect(nav.textContent).not.toContain('LINE アカウント');
  });

  it('renders the quota notice above the page', () => {
    const main = render('/admin', {
      ...data,
      quota: { level: 'error', title: '上限に達しました', message: '一斉配信を一時停止しています。' },
    }).querySelector('main')!;
    expect(main.firstElementChild!.textContent).toContain('上限に達しました');
  });

  it('still renders with no data (before the server side is wired)', () => {
    const root = render('/admin', {});
    expect(root.querySelector('main')).not.toBeNull();
    expect(root.textContent).toContain('LINE アカウントが登録されていません');
  });
});

describe('AccountSwitcher (in the shell)', () => {
  it('is a menu button; arrows move, Esc closes and returns focus, Enter selects', async () => {
    const onSelect = vi.fn();
    const m = mount(
      <AdminShell data={data} currentPath="/admin" onSelectAccount={onSelect}>
        <p>本文</p>
      </AdminShell>,
    );
    const button = m.container.querySelector<HTMLButtonElement>('aside .lc-account__button')!;
    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.textContent).toContain('デモ公式アカウント');
    expect(button.textContent).toContain('操作中');

    button.focus();
    key(button, 'ArrowDown');
    await flushFrames();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const menu = m.container.querySelector(`[id="${button.getAttribute('aria-controls')}"]`)!;
    expect(menu.getAttribute('role')).toBe('menu');
    const items = menu.querySelectorAll<HTMLButtonElement>('[role=menuitemradio]');
    expect(items).toHaveLength(2);
    expect(items[0]!.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(items[0]);

    key(items[0]!, 'ArrowDown');
    expect(document.activeElement).toBe(items[1]);
    key(items[1]!, 'ArrowDown');
    expect(document.activeElement).toBe(items[0]);

    key(items[0]!, 'Escape');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button);

    key(button, 'ArrowDown');
    await flushFrames();
    click(items[1]!);
    expect(onSelect).toHaveBeenCalledWith('a2');
    expect(document.activeElement).toBe(button);
    m.unmount();
  });

  it('posts a form with accountId and returnTo when no callback is given', () => {
    const root = ssr(
      <AdminShell data={{ ...data, endpoints: { selectAccount: '/admin/account' } }} currentPath="/admin/friends">
        <p />
      </AdminShell>,
    );
    const form = root.querySelector<HTMLFormElement>('aside form[action="/admin/account"]')!;
    expect(form.getAttribute('method')).toBe('post');
    expect(form.querySelector<HTMLInputElement>('input[name=accountId]')!.getAttribute('value')).toBe('a1');
    expect(form.querySelector<HTMLInputElement>('input[name=returnTo]')!.getAttribute('value')).toBe('/admin/friends');
  });
});

describe('mobile menu', () => {
  it('opens a drawer from a button with aria-expanded and closes on Esc', () => {
    const m = mount(
      <AdminShell data={data} currentPath="/admin">
        <p>本文</p>
      </AdminShell>,
    );
    const menuButton = m.container.querySelector<HTMLButtonElement>('.lc-shell__menu-button')!;
    const drawer = m.container.querySelector<HTMLDialogElement>(`[id="${menuButton.getAttribute('aria-controls')}"]`)!;
    expect(menuButton.getAttribute('aria-expanded')).toBe('false');
    click(menuButton);
    expect(menuButton.getAttribute('aria-expanded')).toBe('true');
    expect(drawer.open).toBe(true);
    expect(drawer.querySelector('nav')).not.toBeNull();
    key(drawer.querySelector('a')!, 'Escape');
    expect(menuButton.getAttribute('aria-expanded')).toBe('false');
    expect(drawer.open).toBe(false);
    expect(document.activeElement).toBe(menuButton);
    m.unmount();
  });
});
