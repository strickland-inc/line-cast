// /admin/staff の loader と action（owner だけ）。
import { staffMembers } from '@schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import * as page from '../../../pages/admin/staff/index.server';
import { createStaff, testDb } from '../../helpers';
import { callPage, loadProps } from '../booking/page-app';
import { runAction } from './run-action';

async function row(id: string) {
  const [r] = await testDb().select().from(staffMembers).where(eq(staffMembers.id, id));
  return r;
}

describe('/admin/staff', () => {
  it('未ログインは /admin/login へ', async () => {
    const res = await callPage(page, 'GET', '/admin/staff');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/admin/login');
  });

  it.each(['admin', 'staff'] as const)('%s は画面も操作も 403', async (role) => {
    const me = await createStaff({ role });
    expect((await callPage(page, 'GET', '/admin/staff', { apiKey: me.apiKey })).status).toBe(403);
    const res = await callPage(page, 'POST', '/admin/staff?create', { apiKey: me.apiKey, json: { name: 'x', role: 'staff' } });
    expect(res.status).toBe(403);
  });

  it('一覧のキーは先頭と末尾の4字だけ', async () => {
    const owner = await createStaff({ role: 'owner' });
    const props = await loadProps(page, '/admin/staff', { apiKey: owner.apiKey });
    const me = props.staff.find((s: { id: string }) => s.id === owner.id);
    expect(me.apiKey).toBe(`${owner.apiKey.slice(0, 4)}••••••••${owner.apiKey.slice(-4)}`);
    expect(JSON.stringify(props)).not.toContain(owner.apiKey);
  });

  it('追加すると、発行したキーを一度だけ結果に返す。owner は作れない', async () => {
    const owner = await createStaff({ role: 'owner' });
    const res = await runAction(page.actions.create, { apiKey: owner.apiKey, json: { name: '受付 花子', email: '', role: 'admin' } });
    expect(res.status).toBeLessThan(300);
    expect(res.result).toMatchObject({ kind: 'apiKey', staffName: '受付 花子', apiKey: expect.stringMatching(/^lh_[0-9a-f]{32}$/) });
    const [created] = await testDb().select().from(staffMembers).where(eq(staffMembers.apiKey, res.result.apiKey));
    expect(created).toMatchObject({ role: 'admin', email: null, isActive: 1 });

    const asOwner = await callPage(page, 'POST', '/admin/staff?create', { apiKey: owner.apiKey, json: { name: 'x', role: 'owner' } });
    expect(asOwner.status).toBe(400);
  });

  it('入力の誤りは欄ごとの文', async () => {
    const owner = await createStaff({ role: 'owner' });
    const res = await callPage(page, 'POST', '/admin/staff?create', { apiKey: owner.apiKey, json: { name: '', email: 'not-mail', role: 'staff' } });
    expect(res.status).toBe(400);
    expect(res.text).toContain('名前を入力してください');
    expect(res.text).toContain('メールアドレスの形で入力してください');
  });

  it('編集、無効化、キーの再生成、削除', async () => {
    const owner = await createStaff({ role: 'owner' });
    const target = await createStaff({ role: 'staff' });
    const opts = { apiKey: owner.apiKey };

    expect((await callPage(page, 'POST', '/admin/staff?update', { ...opts, json: { id: target.id, name: '新しい名前', email: 'a@example.test', role: 'admin' } })).status).toBeLessThan(300);
    expect(await row(target.id)).toMatchObject({ name: '新しい名前', email: 'a@example.test', role: 'admin' });

    expect((await callPage(page, 'POST', '/admin/staff?setActive', { ...opts, json: { id: target.id, isActive: false } })).status).toBeLessThan(300);
    expect((await row(target.id))!.isActive).toBe(0);

    const regenerated = await runAction(page.actions.regenerate, { ...opts, json: { id: target.id } });
    expect(regenerated.result.apiKey).not.toBe(target.apiKey);
    expect((await row(target.id))!.apiKey).toBe(regenerated.result.apiKey);

    expect((await callPage(page, 'POST', '/admin/staff?delete', { ...opts, json: { id: target.id } })).status).toBeLessThan(300);
    expect(await row(target.id)).toBeUndefined();
  });

  it('owner の行は画面から変えられない', async () => {
    const owner = await createStaff({ role: 'owner' });
    const other = await createStaff({ role: 'owner' });
    for (const [name, json] of [
      ['setActive', { id: other.id, isActive: false }],
      ['regenerate', { id: other.id }],
      ['delete', { id: other.id }],
    ] as const) {
      const res = await callPage(page, 'POST', `/admin/staff?${name}`, { apiKey: owner.apiKey, json });
      expect(res.status).toBe(400);
      expect(res.json().error).toBe('オーナーは画面から変更できません');
    }
    expect((await row(other.id))!.isActive).toBe(1);
  });

  it('存在しないスタッフは日本語の文で 404', async () => {
    const owner = await createStaff({ role: 'owner' });
    const res = await callPage(page, 'POST', '/admin/staff?delete', { apiKey: owner.apiKey, json: { id: 'nope' } });
    expect(res.status).toBe(404);
    expect(res.json().error).toBe('スタッフが見つかりません。画面を読み直してください');
  });
});
