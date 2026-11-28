// /admin/booking/menus の loader と action。
import { describe, expect, it } from 'vite-plus/test';
import * as page from '../../../pages/admin/booking/menus/index.server';
import { createLineAccount, createStaff, testDb } from '../../helpers';
import { insertMenu } from '../../booking/salon-fixtures';
import { callPage, loadProps } from './page-app';
import { sql } from 'drizzle-orm';

describe('/admin/booking/menus', () => {
  it('未ログインは /admin/login へ', async () => {
    const res = await callPage(page, 'GET', '/admin/booking/menus');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/admin/login');
  });

  it('選択中のアカウントのメニューだけを出す', async () => {
    const staff = await createStaff({ role: 'staff' });
    const a = await createLineAccount({ liffId: 'liff-a' });
    const b = await createLineAccount();
    await insertMenu(a.id);
    await insertMenu(b.id);
    const props = await loadProps(page, '/admin/booking/menus', { apiKey: staff.apiKey, accountId: a.id });
    expect(props.account).toMatchObject({ id: a.id, liffId: 'liff-a' });
    expect(props.menus).toHaveLength(1);
    expect(props.loadError).toBe(false);
  });

  it('アカウントが無ければ空の状態', async () => {
    const staff = await createStaff();
    const props = await loadProps(page, '/admin/booking/menus', { apiKey: staff.apiKey, accountId: null });
    expect(props.account).toBeNull();
  });

  it('作成・編集・削除（staff でもできる）', async () => {
    const staff = await createStaff({ role: 'staff' });
    const a = await createLineAccount();
    const body = { name: 'カット', category_label: '', description: '', duration_minutes: '45', buffer_after_minutes: '5', base_price: '4000', sort_order: '1', auto_tag_id: '', is_active: true };
    const created = await callPage(page, 'POST', '/admin/booking/menus?save', { apiKey: staff.apiKey, accountId: a.id, json: body });
    expect(created.status).toBeLessThan(300);
    const [row] = await testDb().all<{ id: string; duration_minutes: number; is_active: number }>(sql`SELECT id, duration_minutes, is_active FROM menus WHERE line_account_id = ${a.id}`);
    expect(row).toMatchObject({ duration_minutes: 45, is_active: 1 });

    const updated = await callPage(page, 'POST', '/admin/booking/menus?save', { apiKey: staff.apiKey, accountId: a.id, json: { ...body, id: row!.id, is_active: false } });
    expect(updated.status).toBeLessThan(300);
    const [after] = await testDb().all<{ is_active: number }>(sql`SELECT is_active FROM menus WHERE id = ${row!.id}`);
    expect(after!.is_active).toBe(0);

    const deleted = await callPage(page, 'POST', '/admin/booking/menus?delete', { apiKey: staff.apiKey, accountId: a.id, json: { id: row!.id } });
    expect(deleted.status).toBeLessThan(300);
    const [gone] = await testDb().all<{ deleted_at: string | null }>(sql`SELECT deleted_at FROM menus WHERE id = ${row!.id}`);
    expect(gone!.deleted_at).not.toBeNull();
  });

  it('入力の誤りは欄ごとの文', async () => {
    const staff = await createStaff();
    const a = await createLineAccount();
    const res = await callPage(page, 'POST', '/admin/booking/menus?save', {
      apiKey: staff.apiKey,
      accountId: a.id,
      json: { name: '', duration_minutes: '0', buffer_after_minutes: '0', base_price: 'x', sort_order: '0', is_active: true },
    });
    expect(res.status).toBe(400);
    expect(res.text).toContain('メニュー名を入力してください');
  });

  it('存在しないタグは文で断る', async () => {
    const staff = await createStaff();
    const a = await createLineAccount();
    const res = await callPage(page, 'POST', '/admin/booking/menus?save', {
      apiKey: staff.apiKey,
      accountId: a.id,
      json: { name: 'カット', duration_minutes: '60', buffer_after_minutes: '0', base_price: '1000', sort_order: '0', auto_tag_id: 'nope', is_active: true },
    });
    expect(res.status).toBe(400);
    expect(res.json().error).toBe('選んだタグが見つかりません。タグを選び直してください');
  });
});
