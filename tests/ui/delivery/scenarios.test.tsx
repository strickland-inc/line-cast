// /admin/scenarios の loader と action（認証、役割、選択中のアカウント、入力の誤り）と、一覧の表示。
import '../happy';
import { scenarios } from '@schema';
import { describe, expect, it } from 'vite-plus/test';
import * as page from '../../../pages/admin/scenarios/index.server';
import ScenariosPage from '../../../pages/admin/scenarios/index';
import { createLineAccount, createStaff, testDb } from '../../helpers';
import { ssr } from '../dom';
import { callPage, loadProps } from './page-app';

async function seed() {
  const a1 = await createLineAccount();
  const a2 = await createLineAccount();
  const now = '2026-11-26T10:00:00.000+09:00';
  const base = { triggerType: 'friend_add' as const, isActive: 1, createdAt: now, updatedAt: now };
  await testDb()
    .insert(scenarios)
    .values([
      { id: 's1', name: 'ウェルカム A', lineAccountId: a1.id, ...base },
      { id: 's2', name: 'ウェルカム B', lineAccountId: a2.id, ...base },
      { id: 's3', name: '共通の案内', lineAccountId: null, ...base, isActive: 0 },
    ]);
  return { a1, a2 };
}

describe('/admin/scenarios loader', () => {
  it('未ログインは /admin/login へ転送する', async () => {
    const res = await callPage(page, 'GET', '/admin/scenarios');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/admin/login');
  });

  it('選択中のアカウントのシナリオと共通のシナリオだけを返す', async () => {
    const { a1 } = await seed();
    const staff = await createStaff({ role: 'staff' });
    const props = await loadProps(page, '/admin/scenarios', { apiKey: staff.apiKey, accountId: a1.id });
    expect(props.scenarios.map((s: { name: string }) => s.name).sort()).toEqual(['ウェルカム A', '共通の案内']);
    expect(props.viewer).toEqual({ role: 'staff', canManage: false });
  });
});

describe('/admin/scenarios actions', () => {
  it('staff は作成できない（403）', async () => {
    const { a1 } = await seed();
    const staff = await createStaff({ role: 'staff' });
    const res = await callPage(page, 'POST', '/admin/scenarios?create', {
      apiKey: staff.apiKey,
      accountId: a1.id,
      json: { name: 'x', triggerType: 'friend_add', deliveryMode: 'elapsed' },
    });
    expect(res.status).toBe(403);
  });

  it('作成すると選択中のアカウントを入れ、詳細へ転送する', async () => {
    const { a1 } = await seed();
    const admin = await createStaff({ role: 'admin' });
    const res = await callPage(page, 'POST', '/admin/scenarios?create', {
      apiKey: admin.apiKey,
      accountId: a1.id,
      json: { name: '  新しい案内  ', triggerType: 'manual', deliveryMode: 'absolute_time' },
    });
    expect(res.status).toBe(303);
    const id = new URL(res.headers.get('location')!, 'https://x').searchParams.get('id')!;
    const [row] = await testDb().select().from(scenarios).where((await import('void/db')).eq(scenarios.id, id));
    expect(row).toMatchObject({ name: '新しい案内', lineAccountId: a1.id, deliveryMode: 'absolute_time', isActive: 1 });
  });

  it('名前が空なら日本語の誤りで 400', async () => {
    const owner = await createStaff({ role: 'owner' });
    const res = await callPage(page, 'POST', '/admin/scenarios?create', {
      apiKey: owner.apiKey,
      json: { name: ' ', triggerType: 'friend_add', deliveryMode: 'elapsed' },
    });
    expect(res.status).toBe(400);
    expect(res.json().error).toBe('シナリオ名を入力してください。');
  });

  it('タグ付与時はタグが必須', async () => {
    const owner = await createStaff({ role: 'owner' });
    const res = await callPage(page, 'POST', '/admin/scenarios?create', {
      apiKey: owner.apiKey,
      json: { name: 'a', triggerType: 'tag_added', deliveryMode: 'elapsed' },
    });
    expect(res.status).toBe(400);
  });

  it('有効の切り替えと削除', async () => {
    await seed();
    const owner = await createStaff({ role: 'owner' });
    expect((await callPage(page, 'POST', '/admin/scenarios?toggle', { apiKey: owner.apiKey, json: { id: 's3', isActive: true } })).status).toBe(200);
    const { eq } = await import('void/db');
    expect((await testDb().select().from(scenarios).where(eq(scenarios.id, 's3')))[0]!.isActive).toBe(1);
    expect((await callPage(page, 'POST', '/admin/scenarios?delete', { apiKey: owner.apiKey, json: { id: 's3' } })).status).toBe(200);
    expect(await testDb().select().from(scenarios).where(eq(scenarios.id, 's3'))).toHaveLength(0);
  });

  it('存在しないシナリオの切り替えは 404 と日本語の文', async () => {
    const owner = await createStaff({ role: 'owner' });
    const res = await callPage(page, 'POST', '/admin/scenarios?toggle', { apiKey: owner.apiKey, json: { id: 'nope', isActive: true } });
    expect(res.status).toBe(404);
    expect(res.json().error).toMatch(/見つかりませんでした/);
  });
});

describe('ScenariosPage', () => {
  const base = { id: 's', description: null, triggerTagId: null, createdAt: '', updatedAt: '', stepCount: 2 };
  it('h1 は1つ。staff には作成・削除・切り替えを出さない', () => {
    const root = ssr(
      <ScenariosPage
        viewer={{ role: 'staff', canManage: false }}
        accountId="a1"
        account={{ id: 'a1', name: 'デモ' }}
        tags={[]}
        scenarios={[{ ...base, name: '案内', triggerType: 'friend_add', lineAccountId: null, isActive: true, deliveryMode: 'elapsed' }]}
      />,
    );
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(root.textContent).toContain('全アカウント共通');
    expect(root.textContent).toContain('友だち追加時');
    expect(root.textContent).not.toContain('新規シナリオ');
    expect(root.querySelector('[role="switch"]')).toBeNull();
  });

  it('空のときは案内を出す', () => {
    const root = ssr(<ScenariosPage viewer={{ role: 'owner', canManage: true }} accountId={null} account={null} tags={[]} scenarios={[]} />);
    expect(root.textContent).toContain('シナリオがありません');
  });
});
