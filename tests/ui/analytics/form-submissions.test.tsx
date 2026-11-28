// /admin/form-submissions: 認証、一覧の絞り込みと検索、回答の表（選択中のアカウント・全アカウント）、ページ、名前の変更、画面の表示。
import { formSubmissions, forms } from '@schema';
import { describe, expect, it } from 'vite-plus/test';
import { eq } from 'void/db';
import FormSubmissionsPage from '../../../pages/admin/form-submissions/index';
import { actions, loader, type Props } from '../../../pages/admin/form-submissions/index.server';
import { displayFormName, sortFormsByLatestAnswer } from '../../../src/ui/analytics/form-list';
import { createFriend, createLineAccount, testDb } from '../../helpers';
import { callPage, staffWith } from './harness';
import { headingOrderOk, headings, ssrPage } from './render';

const FIELDS = JSON.stringify([
  { name: 'a', label: '項目A', type: 'text' },
  { name: 'b', label: '項目B', type: 'text' },
  { name: 'c', label: '項目C', type: 'text' },
  { name: 'd', label: '項目D', type: 'text' },
  { name: 'e', label: '項目E', type: 'text' },
]);

async function seed() {
  const a1 = await createLineAccount({ name: '本店' });
  const a2 = await createLineAccount({ name: '支店' });
  const f1 = await createFriend({ lineAccountId: a1.id, displayName: '見本 一郎' });
  const f2 = await createFriend({ lineAccountId: a2.id, displayName: '見本 二葉' });
  await testDb().insert(forms).values([
    { id: 'fm1', name: '来店\\nアンケート', fields: FIELDS, submitCount: 3, createdAt: '2026-11-01T00:00:00.000', updatedAt: '2026-11-01T00:00:00.000' },
    { id: 'fm2', name: '満足度', fields: '[]', isActive: 0, createdAt: '2026-11-02T00:00:00.000', updatedAt: '2026-11-02T00:00:00.000' },
    { id: 'fm3', name: '満足度', fields: '[]', createdAt: '2026-11-03T00:00:00.000', updatedAt: '2026-11-03T00:00:00.000' },
  ]);
  await testDb().insert(formSubmissions).values([
    { id: 's1', formId: 'fm1', friendId: f1.id, data: JSON.stringify({ a: '1', b: '2', c: '3', d: '4', e: '5' }), createdAt: '2026-11-20T10:00:00.000' },
    { id: 's2', formId: 'fm1', friendId: f2.id, data: JSON.stringify({ a: 'x' }), createdAt: '2026-11-21T10:00:00.000' },
    { id: 's3', formId: 'fm1', friendId: null, data: JSON.stringify({ a: 'y' }), createdAt: '2026-11-22T10:00:00.000' },
  ]);
  return { a1, a2, f1, f2 };
}

describe('表示名と並び', () => {
  it('「\\n」の文字と空白を整え、最新の回答の順に並べる', () => {
    expect(displayFormName('来店\\nアンケート  初回 ')).toBe('来店 アンケート 初回');
    const sorted = sortFormsByLatestAnswer([
      { id: 'old', name: '', createdAt: '2026-01-01', lastSubmittedAt: null },
      { id: 'new', name: '', createdAt: '2026-02-01', lastSubmittedAt: null },
      { id: 'ans', name: '', createdAt: '2025-01-01', lastSubmittedAt: '2026-03-01' },
    ]);
    expect(sorted.map((f) => f.id)).toEqual(['ans', 'new', 'old']);
  });
});

describe('loader', () => {
  it('ログインしていなければ /admin/login へ転送する', async () => {
    const res = await callPage(loader, { staff: 'none' });
    expect(res.status).toBe(302);
  });

  it('一覧: 件数、同名、絞り込みと検索', async () => {
    const { a1 } = await seed();
    const all = await callPage<Props>(loader, { accountId: a1.id, staff: await staffWith('staff') });
    expect(all.props.counts).toEqual({ all: 3, answered: 1, unanswered: 2 });
    expect(all.props.forms[0]).toMatchObject({ id: 'fm1', name: '来店 アンケート', submitCount: 3, fieldCount: 5, duplicateName: false });
    expect(all.props.forms.find((f) => f.id === 'fm2')).toMatchObject({ isActive: false, duplicateName: true });
    const unanswered = await callPage<Props>(loader, { accountId: a1.id, path: '/admin/form-submissions?filter=unanswered' });
    expect(unanswered.props.forms.map((f) => f.id).sort()).toEqual(['fm2', 'fm3']);
    const byAccount = await callPage<Props>(loader, { accountId: a1.id, path: '/admin/form-submissions?q=支店' });
    expect(byAccount.props.forms.map((f) => f.id)).toEqual(['fm1']);
  });

  it('回答の表: 選択中のアカウントの回答、?scope=all で全部。先頭4列と他N項目', async () => {
    const { a1 } = await seed();
    const mine = await callPage<Props>(loader, { accountId: a1.id, path: '/admin/form-submissions?form=fm1&submission=s1' });
    expect(mine.props.selected!.total).toBe(1);
    expect(mine.props.selected!.columns.map((c) => c.label)).toEqual(['項目A', '項目B', '項目C', '項目D']);
    expect(mine.props.selected!.extraCount).toBe(1);
    expect(mine.props.selected!.detail!.id).toBe('s1');
    const all = await callPage<Props>(loader, { accountId: a1.id, path: '/admin/form-submissions?form=fm1&scope=all' });
    expect(all.props.selected!.total).toBe(3);
    expect(all.props.selected!.submissions[0]!.id).toBe('s3');
  });

  it('無いフォームは selectedMissing', async () => {
    await seed();
    const res = await callPage<Props>(loader, { path: '/admin/form-submissions?form=none' });
    expect(res.props.selectedMissing).toBe(true);
    expect(res.props.selected).toBeNull();
  });
});

describe('actions.rename', () => {
  it('空の名前は日本語の誤り', async () => {
    await seed();
    const res = await callPage(actions.rename, { method: 'POST', json: { id: 'fm1', name: '  ' } });
    expect(res.status).toBe(422);
    expect(res.errors.name).toBe('フォーム名を入力してください');
  });

  it('staff も名前を変えられる。表示名の形に整えて保存する', async () => {
    await seed();
    const res = await callPage(actions.rename, { method: 'POST', staff: await staffWith('staff'), json: { id: 'fm1', name: ' 美容室｜来店  アンケート ' } });
    expect(res.ok).toBe(true);
    const [row] = await testDb().select().from(forms).where(eq(forms.id, 'fm1'));
    expect(row!.name).toBe('美容室｜来店 アンケート');
  });

  it('無いフォームは 404 の文', async () => {
    const res = await callPage(actions.rename, { method: 'POST', json: { id: 'none', name: 'x' } });
    expect(res.status).toBe(404);
    expect(res.message).toContain('フォームが見つかりません');
  });
});

describe('画面', () => {
  const base: Props = {
    forms: [
      {
        id: 'fm1',
        name: '来店 アンケート',
        isActive: false,
        submitCount: 3,
        createdAt: '2026-11-01T00:00:00.000',
        lastSubmittedAt: '2026-11-20T10:00:00.000',
        fieldCount: 5,
        duplicateName: true,
        usedByAccounts: [{ id: 'a1', name: '本店', count: 2 }],
      },
    ],
    counts: { all: 1, answered: 1, unanswered: 0 },
    loadFailed: false,
    filter: 'all',
    q: '',
    scope: 'account',
    selected: null,
    selectedMissing: false,
    submissionsFailed: false,
    pageSize: 20,
    nowMs: Date.parse('2026-11-20T10:30:00+09:00'),
    accountName: '本店',
  };

  it('h1 は1つ、カードに件数・アカウント・最終回答・停止中・同名あり', () => {
    const { root } = ssrPage(<FormSubmissionsPage {...base} />, { path: '/admin/form-submissions' });
    const h = headings(root);
    expect(h.h1).toEqual(['フォーム回答']);
    expect(headingOrderOk(h.levels)).toBe(true);
    const text = root.textContent!;
    expect(text).toContain('件の回答');
    expect(text).toContain('本店 2件');
    expect(text).toContain('最終回答 30分前');
    expect(text).toContain('停止中');
    expect(text).toContain('同名あり・5項目・作成 11/01');
    expect(root.querySelector('button[aria-label="「来店 アンケート」の名前を変更"]')).not.toBeNull();
  });

  it('回答の表と詳細、チャットへのリンク', () => {
    const sub = { id: 's1', formId: 'fm1', friendId: 'f1', friendName: '見本 一郎', data: { a: '1', e: '5' }, createdAt: '2026-11-20T10:00:00.000' };
    const selected = {
      id: 'fm1',
      name: '来店 アンケート',
      total: 1,
      page: 1,
      totalPages: 1,
      columns: [{ name: 'a', label: '項目A' }],
      extraCount: 1,
      submissions: [sub],
      detail: sub,
      detailFields: [
        { name: 'a', label: '項目A' },
        { name: 'e', label: '項目E' },
      ],
    };
    const { root } = ssrPage(<FormSubmissionsPage {...base} selected={selected} />, {
      path: '/admin/form-submissions',
      query: 'form=fm1&submission=s1',
    });
    const h = headings(root);
    expect(headingOrderOk(h.levels)).toBe(true);
    expect(root.querySelector('table')!.textContent).toContain('他 1 項目');
    expect(root.querySelector('a[href="/admin/chats?friend=f1"]')).not.toBeNull();
    expect(root.textContent).toContain('回答の詳細');
    expect(root.textContent).toContain('項目E');
  });

  it('空と失敗', () => {
    const empty = ssrPage(<FormSubmissionsPage {...base} forms={[]} counts={{ all: 0, answered: 0, unanswered: 0 }} />, {
      path: '/admin/form-submissions',
    }).root;
    expect(empty.textContent).toContain('フォームがまだありません');
    const failed = ssrPage(<FormSubmissionsPage {...base} loadFailed />, { path: '/admin/form-submissions' }).root;
    expect(failed.querySelector('[role="alert"]')!.textContent).toContain('フォームを読み込めませんでした');
    const subFailed = ssrPage(<FormSubmissionsPage {...base} submissionsFailed />, {
      path: '/admin/form-submissions',
      query: 'form=fm1',
    }).root;
    expect(subFailed.textContent).toContain('回答を読み込めませんでした');
  });
});
