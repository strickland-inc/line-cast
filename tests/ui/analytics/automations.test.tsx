// /admin/automations（一覧・作成・編集）: 認証と役割、選択中のアカウントでの絞り込みと作成、JSON の誤り、画面の主要な表示。
import { automationLogs, automations } from '@schema';
import { describe, expect, it } from 'vite-plus/test';
import { eq } from 'void/db';
import EditPage from '../../../pages/admin/automations/edit';
import { action as updateAction, loader as editLoader, type Props as EditProps } from '../../../pages/admin/automations/edit.server';
import AutomationsPage from '../../../pages/admin/automations/index';
import { actions, loader, type Props } from '../../../pages/admin/automations/index.server';
import { action as createAction, loader as newLoader } from '../../../pages/admin/automations/new.server';
import { summarizeAutomationActions } from '../../../src/server/automations/admin-views';
import { createLineAccount, testDb } from '../../helpers';
import { callPage, staffWith } from './harness';
import { headingOrderOk, headings, ssrPage } from './render';

async function seed() {
  const a1 = await createLineAccount({ name: '本店' });
  const a2 = await createLineAccount({ name: '支店' });
  const base = { conditions: '{}', createdAt: '2026-11-01T10:00:00.000', updatedAt: '2026-11-01T10:00:00.000' };
  await testDb().insert(automations).values([
    { ...base, id: 'au-1', name: '本店のルール', eventType: 'friend_add', actions: '[{"type":"add_tag","params":{}}]', lineAccountId: a1.id, priority: 1 },
    {
      ...base,
      id: 'au-common',
      name: '共通のルール',
      description: '全員に効く',
      eventType: 'message_received',
      actions: '[{"type":"send_message","params":{"template_id":"t1"}},{"type":"send_message","params":{"template_id":""}}]',
      lineAccountId: null,
      priority: 5,
    },
    { ...base, id: 'au-2', name: '支店のルール', eventType: 'cv_fire', actions: 'broken', lineAccountId: a2.id },
  ]);
  return { a1, a2 };
}

const validForm = { name: '新しいルール', description: '', eventType: 'friend_add', actionsJson: '[{"type":"add_tag","params":{}}]', conditionsJson: '{}', priority: '3', isActive: true, scope: 'account' };

describe('summarizeAutomationActions', () => {
  it('壊れた JSON や形の違う要素でも落ちず、template_id のある send_message だけ数える', () => {
    expect(summarizeAutomationActions(null)).toEqual({ types: [], templateReferenceCount: 0 });
    expect(summarizeAutomationActions([null, 1, { type: 'send_message', params: null }, { type: 'send_message', params: { template_id: 'x' } }])).toEqual({
      types: ['send_message', 'send_message'],
      templateReferenceCount: 1,
    });
  });
});

describe('一覧の loader と action', () => {
  it('ログインしていなければ /admin/login へ', async () => {
    const res = await callPage(loader, { staff: 'none' });
    expect(res.status).toBe(302);
  });

  it('選択中のアカウントのルールと共通のルールを、優先度の順に出す', async () => {
    const { a1 } = await seed();
    const res = await callPage<Props>(loader, { accountId: a1.id });
    expect(res.props.automations.map((a) => a.id)).toEqual(['au-common', 'au-1']);
    const common = res.props.automations[0]!;
    expect(common).toMatchObject({ lineAccountId: null, templateReferenceCount: 1, actionTypes: ['send_message', 'send_message'] });
    expect(res.props.canManage).toBe(true);
  });

  it('staff は見られるが canManage は false、切替と削除は 403', async () => {
    const { a1 } = await seed();
    const staff = await staffWith('staff');
    const res = await callPage<Props>(loader, { staff, accountId: a1.id });
    expect(res.props.canManage).toBe(false);
    expect((await callPage(actions.toggle, { method: 'POST', staff, json: { id: 'au-1', isActive: false } })).status).toBe(403);
    expect((await callPage(actions.delete, { method: 'POST', staff, json: { id: 'au-1' } })).status).toBe(403);
  });

  it('admin は切替と削除ができる。無い id は 404 の文', async () => {
    await seed();
    const admin = await staffWith('admin');
    expect((await callPage(actions.toggle, { method: 'POST', staff: admin, json: { id: 'au-1', isActive: false } })).ok).toBe(true);
    const [row] = await testDb().select().from(automations).where(eq(automations.id, 'au-1'));
    expect(row!.isActive).toBe(0);
    expect((await callPage(actions.delete, { method: 'POST', staff: admin, json: { id: 'au-1' } })).ok).toBe(true);
    const missing = await callPage(actions.delete, { method: 'POST', staff: admin, json: { id: 'nope' } });
    expect(missing.status).toBe(404);
    expect(missing.message).toContain('見つかりません');
  });
});

describe('作成', () => {
  it('staff は作成の画面も action も 403', async () => {
    const staff = await staffWith('staff');
    expect((await callPage(newLoader, { staff })).status).toBe(403);
    expect((await callPage(createAction, { method: 'POST', staff, json: validForm })).status).toBe(403);
  });

  it('選択中のアカウントの id を入れて作り、一覧へ戻す', async () => {
    const { a2 } = await seed();
    const res = await callPage(createAction, { method: 'POST', accountId: a2.id, json: validForm });
    expect(res.status).toBe(303);
    expect(res.location).toBe('/admin/automations?notice=created');
    const [row] = await testDb().select().from(automations).where(eq(automations.name, '新しいルール'));
    expect(row).toMatchObject({ lineAccountId: a2.id, priority: 3, eventType: 'friend_add', isActive: 1 });
  });

  it('「全アカウント共通」を選ぶと line_account_id は null。無効で作れる', async () => {
    const { a1 } = await seed();
    await callPage(createAction, { method: 'POST', accountId: a1.id, json: { ...validForm, scope: 'all', isActive: false } });
    const [row] = await testDb().select().from(automations).where(eq(automations.name, '新しいルール'));
    expect(row).toMatchObject({ lineAccountId: null, isActive: 0 });
  });

  it('JSON と必須の誤りを、欄ごとの日本語の文で返す', async () => {
    const res = await callPage(createAction, {
      method: 'POST',
      json: { ...validForm, name: '', actionsJson: '[{"type": }', conditionsJson: '[]', priority: '1.5' },
    });
    expect(res.status).toBe(422);
    expect(res.errors.name).toBe('ルール名を入力してください');
    expect(res.errors.priority).toBe('優先度は整数で入力してください');
    const json = await callPage(createAction, { method: 'POST', json: { ...validForm, actionsJson: '[{"type": }', conditionsJson: '[]' } });
    expect(json.errors.actionsJson).toContain('JSON の書き方に誤り');
    expect(json.errors.conditionsJson).toBe('条件はオブジェクト（{ } で囲む）で入力してください');
    const empty = await callPage(createAction, { method: 'POST', json: { ...validForm, actionsJson: '[]' } });
    expect(empty.errors.actionsJson).toContain('1つ以上');
  });
});

describe('編集', () => {
  it('staff は 403。無い id は 404', async () => {
    await seed();
    expect((await callPage(editLoader, { staff: await staffWith('staff'), path: '/admin/automations/edit?id=au-1' })).status).toBe(403);
    expect((await callPage(editLoader, { path: '/admin/automations/edit?id=nope' })).status).toBe(404);
  });

  it('保存されている値とログを出す。読めない JSON はそのまま出す', async () => {
    await seed();
    await testDb().insert(automationLogs).values({ id: 'l1', automationId: 'au-2', friendId: null, eventData: '{}', actionsResult: '[]', status: 'failed', createdAt: '2026-11-20T10:00:00.000' });
    const res = await callPage<EditProps>(editLoader, { path: '/admin/automations/edit?id=au-2' });
    expect(res.props.values).toMatchObject({ name: '支店のルール', actionsJson: 'broken', scope: 'account' });
    expect(res.props.accountName).toBe('支店');
    expect(res.props.logs).toEqual([{ id: 'l1', friendId: null, status: 'failed', createdAt: '2026-11-20T10:00:00.000' }]);
  });

  it('全部の欄を変えられる。アカウントは変えない', async () => {
    const { a1 } = await seed();
    const res = await callPage(updateAction, {
      method: 'POST',
      json: { ...validForm, id: 'au-1', name: '名前を変えた', eventType: 'tag_change', isActive: false, scope: 'all', priority: '9' },
    });
    expect(res.ok).toBe(true);
    const [row] = await testDb().select().from(automations).where(eq(automations.id, 'au-1'));
    expect(row).toMatchObject({ name: '名前を変えた', eventType: 'tag_change', isActive: 0, priority: 9, lineAccountId: a1.id });
  });

  it('staff の保存は 403', async () => {
    await seed();
    const res = await callPage(updateAction, { method: 'POST', staff: await staffWith('staff'), json: { ...validForm, id: 'au-1' } });
    expect(res.status).toBe(403);
  });
});

describe('画面', () => {
  const props: Props = {
    automations: [
      { id: 'au-common', name: '共通のルール', description: '全員に効く', eventType: 'message_received', actionTypes: ['send_message', 'add_tag'], templateReferenceCount: 2, isActive: true, priority: 5, lineAccountId: null },
    ],
    loadFailed: false,
    canManage: true,
    accountName: '本店',
    notice: null,
  };

  it('h1 は1つ、共通の印・説明・テンプレート参照・操作を出す', () => {
    const { root } = ssrPage(<AutomationsPage {...props} />, { path: '/admin/automations' });
    const h = headings(root);
    expect(h.h1).toEqual(['オートメーション']);
    expect(headingOrderOk(h.levels)).toBe(true);
    const table = root.querySelector('table')!;
    expect(table.textContent).toContain('全アカウント共通');
    expect(table.textContent).toContain('全員に効く');
    expect(table.textContent).toContain('メッセージ送信 + タグ追加');
    expect(root.querySelector('a[href="/admin/templates"]')!.textContent).toContain('テンプレート参照 × 2');
    expect(root.querySelector('a[href="/admin/automations/edit?id=au-common"]')).not.toBeNull();
    expect(root.querySelector('[role="switch"]')).not.toBeNull();
  });

  it('staff には作成・編集・削除・切替を出さない', () => {
    const { root } = ssrPage(<AutomationsPage {...props} canManage={false} />, { path: '/admin/automations' });
    expect(root.querySelector('a[href="/admin/automations/new"]')).toBeNull();
    expect(root.querySelector('[role="switch"]')).toBeNull();
    expect(root.querySelector('button[aria-label="「共通のルール」を削除"]')).toBeNull();
    expect(root.querySelector('a[href^="/admin/automations/edit"]')).toBeNull();
    expect(root.textContent).toContain('閲覧のみ');
  });

  it('空と失敗', () => {
    expect(ssrPage(<AutomationsPage {...props} automations={[]} />).root.textContent).toContain('オートメーションがありません');
    const failed = ssrPage(<AutomationsPage {...props} automations={[]} loadFailed />).root;
    expect(failed.querySelector('[role="alert"]')!.textContent).toContain('読み込めませんでした');
  });

  it('編集の画面: h1 は1つ、JSON の欄とログの空の状態', () => {
    const editProps: EditProps = {
      id: 'au-1',
      values: { name: 'ルール', description: '', eventType: 'custom_event', actionsJson: '[]', conditionsJson: '{}', priority: '0', isActive: true, scope: 'all' },
      accountName: null,
      logs: [],
      logsFailed: false,
    };
    const { root } = ssrPage(<EditPage {...editProps} />, { path: '/admin/automations/edit' });
    const h = headings(root);
    expect(h.h1).toEqual(['オートメーションの編集']);
    expect(headingOrderOk(h.levels)).toBe(true);
    expect(root.textContent).toContain('全アカウント共通（作成後は変えられません）');
    // 一覧に無いイベントタイプも選択肢に残す
    expect(root.querySelector('option[value="custom_event"]')).not.toBeNull();
    expect(root.textContent).toContain('まだ実行されていません');
  });
});
