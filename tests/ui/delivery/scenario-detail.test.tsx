// /admin/scenarios/detail と /admin/friend-add-settings の loader と action、画面の主な表示。
import '../happy';
import { scenarioSteps, scenarios, tags, templates } from '@schema';
import { describe, expect, it } from 'vite-plus/test';
import { eq } from 'void/db';
import * as detail from '../../../pages/admin/scenarios/detail.server';
import DetailPage from '../../../pages/admin/scenarios/detail';
import * as fas from '../../../pages/admin/friend-add-settings/index.server';
import FasPage from '../../../pages/admin/friend-add-settings/index';
import { createLineAccount, createStaff, testDb } from '../../helpers';
import { ssr } from '../dom';
import { callPage, loadProps } from './page-app';

const now = '2026-11-26T10:00:00.000+09:00';

async function seedScenario(mode: 'relative' | 'elapsed' | 'absolute_time' = 'elapsed', lineAccountId: string | null = null) {
  await testDb().insert(scenarios).values({ id: 'sc', name: 'ようこそ', triggerType: 'friend_add', deliveryMode: mode, isActive: 1, lineAccountId, createdAt: now, updatedAt: now });
  await testDb().insert(tags).values({ id: 't1', name: '見込み', color: '#000000', createdAt: now });
  await testDb()
    .insert(scenarioSteps)
    .values([
      { id: 'st1', scenarioId: 'sc', stepOrder: 1, delayMinutes: 0, offsetDays: 0, offsetMinutes: 0, messageType: 'text', messageContent: 'はじめまして', createdAt: now },
      { id: 'st2', scenarioId: 'sc', stepOrder: 2, delayMinutes: 0, offsetDays: 1, offsetMinutes: 60, messageType: 'text', messageContent: '2日目の案内', createdAt: now },
    ]);
}

const step = (extra: Record<string, unknown> = {}) => ({
  scenarioId: 'sc',
  stepOrder: 3,
  offsetDays: 2,
  offsetMinutes: 90,
  messageType: 'text',
  messageContent: '3通目',
  conditionType: '',
  ...extra,
});

describe('/admin/scenarios/detail loader', () => {
  it('id が無い・見つからないときは状態を返す', async () => {
    const staff = await createStaff();
    expect((await loadProps(detail, '/admin/scenarios/detail', { apiKey: staff.apiKey })).state).toBe('missing-id');
    expect((await loadProps(detail, '/admin/scenarios/detail?id=x', { apiKey: staff.apiKey })).state).toBe('not-found');
  });

  it('ステップ、到達率、タグ、テンプレートを返し、テンプレート参照は今の内容を出す', async () => {
    await seedScenario();
    await testDb().insert(templates).values({ id: 'tp', name: '共通の挨拶', category: 'general', messageType: 'text', messageContent: '最新の挨拶', createdAt: now, updatedAt: now });
    await testDb().update(scenarioSteps).set({ templateId: 'tp' }).where(eq(scenarioSteps.id, 'st1'));
    const staff = await createStaff();
    const props = await loadProps(detail, '/admin/scenarios/detail?id=sc', { apiKey: staff.apiKey });
    expect(props.state).toBe('ok');
    expect(props.steps.map((s: { resolvedContent: string }) => s.resolvedContent)).toEqual(['最新の挨拶', '2日目の案内']);
    expect(props.stats.enrolledTotal).toBe(0);
    expect(props.tags).toEqual([{ id: 't1', name: '見込み' }]);
  });

  it('未ログインは転送', async () => {
    expect((await callPage(detail, 'GET', '/admin/scenarios/detail?id=sc')).status).toBe(302);
  });
});

describe('/admin/scenarios/detail actions', () => {
  it('staff はステップを足せない', async () => {
    await seedScenario();
    const staff = await createStaff({ role: 'staff' });
    expect((await callPage(detail, 'POST', '/admin/scenarios/detail?addStep', { apiKey: staff.apiKey, json: step() })).status).toBe(403);
  });

  it('経過時間のステップを足し、条件分岐と到達タグを保存する', async () => {
    await seedScenario();
    const admin = await createStaff({ role: 'admin' });
    const res = await callPage(detail, 'POST', '/admin/scenarios/detail?addStep', {
      apiKey: admin.apiKey,
      json: step({ conditionType: 'tag_exists', conditionValue: 't1', nextStepOnFalse: 1, onReachTagId: 't1' }),
    });
    expect(res.status).toBe(200);
    const [row] = await testDb().select().from(scenarioSteps).where(eq(scenarioSteps.stepOrder, 3));
    expect(row).toMatchObject({ offsetDays: 2, offsetMinutes: 90, conditionType: 'tag_exists', conditionValue: 't1', nextStepOnFalse: 1, onReachTagId: 't1' });
  });

  it('carousel は flex として保存し、壊れた JSON は日本語の 400', async () => {
    await seedScenario();
    const owner = await createStaff({ role: 'owner' });
    const bad = await callPage(detail, 'POST', '/admin/scenarios/detail?addStep', { apiKey: owner.apiKey, json: step({ messageType: 'flex', messageContent: '{' }) });
    expect(bad.status).toBe(400);
    expect(bad.json().error).toBe('Flex メッセージの JSON が不正です。');
    const ok = await callPage(detail, 'POST', '/admin/scenarios/detail?addStep', {
      apiKey: owner.apiKey,
      json: step({ messageType: 'carousel', messageContent: JSON.stringify({ type: 'carousel', contents: [] }) }),
    });
    expect(ok.status).toBe(200);
    const [row] = await testDb().select().from(scenarioSteps).where(eq(scenarioSteps.stepOrder, 3));
    expect(row!.messageType).toBe('flex');
  });

  it('番号が重なると日本語の 409、時間が範囲外なら 400', async () => {
    await seedScenario();
    const owner = await createStaff({ role: 'owner' });
    const dup = await callPage(detail, 'POST', '/admin/scenarios/detail?addStep', { apiKey: owner.apiKey, json: step({ stepOrder: 1 }) });
    expect(dup.status).toBe(409);
    expect(dup.json().error).toMatch(/同じ番号/);
    const range = await callPage(detail, 'POST', '/admin/scenarios/detail?addStep', { apiKey: owner.apiKey, json: step({ offsetMinutes: 1500 }) });
    expect(range.status).toBe(400);
  });

  it('時刻指定のシナリオは deliveryTime を求める', async () => {
    await seedScenario('absolute_time');
    const owner = await createStaff({ role: 'owner' });
    const res = await callPage(detail, 'POST', '/admin/scenarios/detail?addStep', {
      apiKey: owner.apiKey,
      json: { scenarioId: 'sc', stepOrder: 3, offsetDays: 1, deliveryTime: '25:00', messageType: 'text', messageContent: 'a' },
    });
    expect(res.status).toBe(400);
    expect(res.json().error).toBe('配信する時刻を選んでください。');
  });

  it('テンプレート指定はテンプレートの本文を予備として写す', async () => {
    await seedScenario();
    await testDb().insert(templates).values({ id: 'tp', name: 'カード', category: 'general', messageType: 'carousel', messageContent: '{"type":"carousel","contents":[]}', createdAt: now, updatedAt: now });
    const owner = await createStaff({ role: 'owner' });
    const res = await callPage(detail, 'POST', '/admin/scenarios/detail?updateStep', { apiKey: owner.apiKey, json: step({ stepId: 'st2', stepOrder: 2, templateId: 'tp' }) });
    expect(res.status).toBe(200);
    const [row] = await testDb().select().from(scenarioSteps).where(eq(scenarioSteps.id, 'st2'));
    expect(row).toMatchObject({ templateId: 'tp', messageType: 'flex', messageContent: '{"type":"carousel","contents":[]}' });
  });

  it('上下の入れ替え、削除、基本情報の保存', async () => {
    await seedScenario();
    const owner = await createStaff({ role: 'owner' });
    expect((await callPage(detail, 'POST', '/admin/scenarios/detail?swap', { apiKey: owner.apiKey, json: { scenarioId: 'sc', stepId: 'st1', otherStepId: 'st2' } })).status).toBe(200);
    const rows = await testDb().select().from(scenarioSteps).where(eq(scenarioSteps.scenarioId, 'sc'));
    expect(Object.fromEntries(rows.map((r) => [r.id, r.stepOrder]))).toEqual({ st1: 2, st2: 1 });
    expect((await callPage(detail, 'POST', '/admin/scenarios/detail?deleteStep', { apiKey: owner.apiKey, json: { scenarioId: 'sc', stepId: 'st1' } })).status).toBe(200);
    expect(await testDb().select().from(scenarioSteps).where(eq(scenarioSteps.id, 'st1'))).toHaveLength(0);
    const upd = await callPage(detail, 'POST', '/admin/scenarios/detail?update', {
      apiKey: owner.apiKey,
      json: { scenarioId: 'sc', name: '新しい名前', description: '', triggerType: 'manual', isActive: false },
    });
    expect(upd.status).toBe(200);
    expect((await testDb().select().from(scenarios).where(eq(scenarios.id, 'sc')))[0]).toMatchObject({ name: '新しい名前', triggerType: 'manual', isActive: 0 });
  });

  it('一括プレビューは全員が使え、結果を shared に置く', async () => {
    await seedScenario();
    const staff = await createStaff({ role: 'staff' });
    const res = await callPage(detail, 'POST', '/admin/scenarios/detail?preview', {
      apiKey: staff.apiKey,
      json: { scenarioId: 'sc', startAt: '2026-12-01T09:00:00.000+09:00' },
    });
    expect(res.status).toBe(200);
    const result = res.shared.deliveryResult as { kind: string; steps: Array<{ deliveryAtLabel: string }> };
    expect(result.kind).toBe('preview');
    expect(result.steps.map((s) => s.deliveryAtLabel)).toEqual(['Day 0 09:00 (火)', 'Day 1 10:00 (水)']);
  });
});

describe('ScenarioDetailPage', () => {
  it('h1 は1つ。staff には編集の操作を出さない', async () => {
    await seedScenario();
    const staff = await createStaff({ role: 'staff' });
    const props = await loadProps(detail, '/admin/scenarios/detail?id=sc', { apiKey: staff.apiKey });
    const root = ssr(<DetailPage {...props} />);
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(root.textContent).toContain('登録から1日1時間後');
    expect(root.textContent).toContain('閲覧のみ');
    expect(root.textContent).not.toContain('ステップ追加');
  });

  it('見つからないときは一覧へのリンク', () => {
    const root = ssr(<DetailPage viewer={{ role: 'owner', canManage: true }} state="not-found" />);
    expect(root.textContent).toContain('シナリオが見つかりません');
    expect(root.querySelector('a[href="/admin/scenarios"]')).not.toBeNull();
  });
});

describe('/admin/friend-add-settings', () => {
  it('アカウントごとの枠、共通、削除済みアカウントのシナリオ', async () => {
    const a1 = await createLineAccount({ name: '本店' });
    const a2 = await createLineAccount({ name: '支店' });
    const base = { triggerType: 'friend_add' as const, createdAt: now, updatedAt: now };
    await testDb()
      .insert(scenarios)
      .values([
        { id: 'own', name: '本店の歓迎', lineAccountId: a1.id, isActive: 1, ...base },
        { id: 'common', name: '共通の歓迎', lineAccountId: null, isActive: 0, ...base },
        { id: 'gone', name: '旧アカウントの歓迎', lineAccountId: 'deleted-account', isActive: 1, ...base },
        { id: 'tag', name: 'タグの案内', lineAccountId: a1.id, isActive: 1, ...base, triggerType: 'tag_added' },
      ]);
    const staff = await createStaff();
    const props = await loadProps(fas, '/admin/friend-add-settings', { apiKey: staff.apiKey, accountId: a1.id });
    const byName = Object.fromEntries(props.accounts.map((a: { name: string }) => [a.name, a]));
    expect(byName['本店'].scenarios.map((s: { id: string }) => s.id)).toEqual(['own', 'common']);
    expect(byName['本店'].activeCount).toBe(1);
    expect(byName['支店'].activeCount).toBe(0);
    expect(props.orphans.map((s: { id: string }) => s.id)).toEqual(['gone']);
    const root = ssr(<FasPage {...props} />);
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(root.textContent).toContain('有効 0 件・新しい友だちに何も届きません');
    expect(root.textContent).toContain('全アカウント共通');
    expect(root.textContent).toContain('元のアカウント ID：deleted-account');
    void a2;
  });

  it('作成は owner・admin だけ。無効の friend_add シナリオを作って詳細へ', async () => {
    const a1 = await createLineAccount({ name: '本店' });
    const staff = await createStaff({ role: 'staff' });
    expect((await callPage(fas, 'POST', '/admin/friend-add-settings?create', { apiKey: staff.apiKey, json: { lineAccountId: a1.id, name: 'x' } })).status).toBe(403);
    const admin = await createStaff({ role: 'admin' });
    const res = await callPage(fas, 'POST', '/admin/friend-add-settings?create', { apiKey: admin.apiKey, json: { lineAccountId: a1.id, name: '本店 ウェルカム' } });
    expect(res.status).toBe(303);
    const [row] = await testDb().select().from(scenarios);
    expect(row).toMatchObject({ name: '本店 ウェルカム', triggerType: 'friend_add', isActive: 0, lineAccountId: a1.id });
    expect(res.headers.get('location')).toBe(`/admin/scenarios/detail?id=${row!.id}`);
  });

  it('切り替えは friend_add のシナリオだけ', async () => {
    await testDb().insert(scenarios).values({ id: 'm', name: '手動', triggerType: 'manual', isActive: 1, createdAt: now, updatedAt: now });
    const owner = await createStaff({ role: 'owner' });
    expect((await callPage(fas, 'POST', '/admin/friend-add-settings?toggle', { apiKey: owner.apiKey, json: { id: 'm', isActive: false } })).status).toBe(400);
  });
});
