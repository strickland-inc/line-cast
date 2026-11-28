// /admin/users の loader と action（owner と admin だけ。読み取り専用）。
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import * as page from '../../../pages/admin/users/index.server';
import { resetDuplicatesCache, resetUsersGroupedCache } from '../../../src/server/users';
import { createFriend, createLineAccount, createStaff } from '../../helpers';
import { callPage, loadProps } from '../booking/page-app';

describe('/admin/users', () => {
  beforeEach(() => {
    resetUsersGroupedCache();
    resetDuplicatesCache();
  });

  it('未ログインは /admin/login へ。staff は 403', async () => {
    expect((await callPage(page, 'GET', '/admin/users')).status).toBe(302);
    const staff = await createStaff({ role: 'staff' });
    expect((await callPage(page, 'GET', '/admin/users', { apiKey: staff.apiKey })).status).toBe(403);
    expect((await callPage(page, 'POST', '/admin/users?recalculate', { apiKey: staff.apiKey })).status).toBe(403);
  });

  it('同じ人を1行にまとめ、集計と絞り込みとページを返す', async () => {
    const a = await createLineAccount({ name: 'A 店' });
    const b = await createLineAccount({ name: 'B 店' });
    // 同じ user_id の2行は1人にまとまる
    await createFriend({ lineAccountId: a.id, displayName: '重複 太郎', userId: 'u-1' });
    await createFriend({ lineAccountId: b.id, displayName: '重複 太郎', userId: 'u-1' });
    await createFriend({ lineAccountId: a.id, displayName: '単独 花子' });
    const admin = await createStaff({ role: 'admin' });

    const all = await loadProps(page, '/admin/users', { apiKey: admin.apiKey });
    expect(all.loadError).toBe(false);
    expect(all.total).toBe(2);
    expect(all.stats).toMatchObject({ totalFollowing: 3, uniquePeople: 2, friendDups: 1 });
    expect(all.accounts.map((x: { name: string }) => x.name)).toEqual(['A 店', 'B 店']);

    const dups = await loadProps(page, '/admin/users?onlyDups=1', { apiKey: admin.apiKey });
    expect(dups.rows).toHaveLength(1);
    expect(dups.rows[0].accounts).toHaveLength(2);
    expect(dups.filters).toMatchObject({ onlyDups: true, q: '', page: 1 });

    const search = await loadProps(page, `/admin/users?q=${encodeURIComponent('花子')}`, { apiKey: admin.apiKey });
    expect(search.rows.map((r: { displayName: string }) => r.displayName)).toEqual(['単独 花子']);

    const byAccount = await loadProps(page, `/admin/users?account=${b.id}`, { apiKey: admin.apiKey });
    expect(byAccount.total).toBe(1);

    const page2 = await loadProps(page, '/admin/users?page=2', { apiKey: admin.apiKey });
    expect(page2.rows).toHaveLength(0);
    expect(page2.page).toBe(2);
  });

  it('再計算は控えを使わずに集め直す', async () => {
    const a = await createLineAccount();
    await createFriend({ lineAccountId: a.id });
    const owner = await createStaff({ role: 'owner' });
    expect((await loadProps(page, '/admin/users', { apiKey: owner.apiKey })).total).toBe(1);
    await createFriend({ lineAccountId: a.id });
    // 5分の控えがあるので、まだ1件
    expect((await loadProps(page, '/admin/users', { apiKey: owner.apiKey })).total).toBe(1);
    expect((await callPage(page, 'POST', '/admin/users?recalculate', { apiKey: owner.apiKey })).status).toBeLessThan(300);
    expect((await loadProps(page, '/admin/users', { apiKey: owner.apiKey })).total).toBe(2);
  });
});
