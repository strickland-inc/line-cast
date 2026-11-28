// /admin/auto-replies: 認証と役割、選択中のアカウントでの絞り込み、返信方法ごとの保存と誤りの文、画面の主要な表示。
import { autoReplies, templates } from '@schema';
import { describe, expect, it } from 'vite-plus/test';
import { eq } from 'void/db';
import AutoRepliesPage from '../../../pages/admin/auto-replies/index';
import { actions, loader, type Props } from '../../../pages/admin/auto-replies/index.server';
import { draftFromRule } from '../../../src/ui/analytics/autoreply-dialog';
import { createLineAccount, testDb } from '../../helpers';
import { callPage, staffWith } from './harness';
import { headingOrderOk, headings, ssrPage } from './render';

async function seed() {
  const a1 = await createLineAccount({ name: '本店' });
  const a2 = await createLineAccount({ name: '支店' });
  await testDb().insert(templates).values({ id: 'tpl-1', name: '営業時間', messageType: 'text', messageContent: '10時から19時です' });
  await testDb().insert(autoReplies).values([
    { id: 'ar-1', keyword: '営業時間', matchType: 'contains', responseType: 'text', responseContent: '10時から', lineAccountId: a1.id, createdAt: '2026-11-01T10:00:00.000' },
    { id: 'ar-common', keyword: '予約', matchType: 'exact', responseType: 'silent', responseContent: '', lineAccountId: null, createdAt: '2026-11-02T10:00:00.000' },
    { id: 'ar-2', keyword: '支店だけ', matchType: 'exact', responseType: 'text', responseContent: 'x', lineAccountId: a2.id, createdAt: '2026-11-03T10:00:00.000' },
  ]);
  return { a1, a2 };
}

const textForm = { keyword: '地図', matchType: 'exact', mode: 'text', text: '駅から5分です', isActive: true, scope: 'account' };

describe('loader', () => {
  it('ログインしていなければ /admin/login へ', async () => {
    expect((await callPage(loader, { staff: 'none' })).status).toBe(302);
  });

  it('選択中のアカウントのルールと共通のルール、適用アカウント、テンプレートを出す', async () => {
    const { a1 } = await seed();
    const res = await callPage<Props>(loader, { accountId: a1.id });
    // baseline が入れる組み込みのルール（builtin-…）は除いて比べる
    expect(res.props.rules.map((r) => r.id).filter((id) => id.startsWith('ar-'))).toEqual(['ar-common', 'ar-1']);
    expect(res.props.rules.some((r) => r.id === 'ar-2')).toBe(false);
    const own = res.props.rules.find((r) => r.id === 'ar-1')!;
    expect(own.effectiveAccounts.map((e) => [e.accountName, e.status])).toEqual([
      ['支店', 'not_applicable'],
      ['本店', 'reply'],
    ]);
    expect(res.props.templates).toEqual([{ id: 'tpl-1', name: '営業時間', messageType: 'text' }]);
    expect(res.props.canManage).toBe(true);
  });

  it('staff は見られるが canManage は false', async () => {
    await seed();
    const res = await callPage<Props>(loader, { staff: await staffWith('staff') });
    expect(res.props.canManage).toBe(false);
  });
});

describe('保存と削除', () => {
  it('staff は作成・削除とも 403', async () => {
    await seed();
    const staff = await staffWith('staff');
    expect((await callPage(actions.save, { method: 'POST', staff, json: textForm })).status).toBe(403);
    expect((await callPage(actions.delete, { method: 'POST', staff, json: { id: 'ar-1' } })).status).toBe(403);
  });

  it('テキストで作ると、選択中のアカウントの id で保存する', async () => {
    const { a2 } = await seed();
    const res = await callPage(actions.save, { method: 'POST', accountId: a2.id, json: textForm });
    expect(res.ok).toBe(true);
    const [row] = await testDb().select().from(autoReplies).where(eq(autoReplies.keyword, '地図'));
    expect(row).toMatchObject({ responseType: 'text', responseContent: '駅から5分です', lineAccountId: a2.id, isActive: 1 });
  });

  it('全アカウント共通・無効・テンプレートで作ると、テンプレートの本文を写す', async () => {
    await seed();
    await callPage(actions.save, { method: 'POST', json: { ...textForm, mode: 'template', templateId: 'tpl-1', scope: 'all', isActive: false } });
    const [row] = await testDb().select().from(autoReplies).where(eq(autoReplies.keyword, '地図'));
    expect(row).toMatchObject({ templateId: 'tpl-1', responseContent: '10時から19時です', lineAccountId: null, isActive: 0 });
  });

  it('画像は https の URL を JSON にして保存する。プレビューは空なら同じ URL', async () => {
    await seed();
    await callPage(actions.save, { method: 'POST', json: { ...textForm, mode: 'image', imageUrl: 'https://example.com/a.png', previewUrl: '' } });
    const [row] = await testDb().select().from(autoReplies).where(eq(autoReplies.keyword, '地図'));
    expect(JSON.parse(row!.responseContent)).toEqual({ originalContentUrl: 'https://example.com/a.png', previewImageUrl: 'https://example.com/a.png' });
  });

  it('誤りは欄ごとの日本語の文', async () => {
    await seed();
    const keyword = await callPage(actions.save, { method: 'POST', json: { ...textForm, keyword: '' } });
    expect(keyword.errors.keyword).toBe('キーワードを入力してください');
    const template = await callPage(actions.save, { method: 'POST', json: { ...textForm, mode: 'template' } });
    expect(template.errors.templateId).toBe('テンプレートを選んでください');
    const text = await callPage(actions.save, { method: 'POST', json: { ...textForm, text: '  ' } });
    expect(text.errors.text).toBe('返信内容を入力してください');
    const image = await callPage(actions.save, { method: 'POST', json: { ...textForm, mode: 'image', imageUrl: 'http://example.com/a.png' } });
    expect(image.errors.imageUrl).toContain('https://');
    const flex = await callPage(actions.save, { method: 'POST', json: { ...textForm, mode: 'flex', flexJson: '{bad' } });
    expect(flex.errors.flexJson).toContain('JSON の書き方に誤り');
  });

  it('編集は欄を変え、元のアカウントを保つ。削除は消える', async () => {
    const { a1, a2 } = await seed();
    const res = await callPage(actions.save, {
      method: 'POST',
      accountId: a2.id,
      json: { ...textForm, id: 'ar-1', keyword: '営業日', matchType: 'contains', mode: 'silent', isActive: false },
    });
    expect(res.ok).toBe(true);
    const [row] = await testDb().select().from(autoReplies).where(eq(autoReplies.id, 'ar-1'));
    expect(row).toMatchObject({ keyword: '営業日', responseType: 'silent', lineAccountId: a1.id, isActive: 0 });
    expect((await callPage(actions.delete, { method: 'POST', json: { id: 'ar-1' } })).ok).toBe(true);
    expect(await testDb().select().from(autoReplies).where(eq(autoReplies.id, 'ar-1'))).toHaveLength(0);
    const missing = await callPage(actions.delete, { method: 'POST', json: { id: 'ar-1' } });
    expect(missing.status).toBe(404);
    expect(missing.message).toContain('見つかりません');
  });
});

describe('draftFromRule', () => {
  it('保存されたルールを返信方法の欄に戻す', () => {
    const base = { id: 'r', keyword: 'k', matchType: 'exact', templateId: null, lineAccountId: null, isActive: true };
    expect(draftFromRule({ ...base, responseType: 'silent', responseContent: '' })).toMatchObject({ mode: 'silent', scope: 'all' });
    expect(draftFromRule({ ...base, responseType: 'text', responseContent: 'x', templateId: 't' })).toMatchObject({ mode: 'template', templateId: 't' });
    expect(
      draftFromRule({ ...base, responseType: 'image', responseContent: '{"originalContentUrl":"https://a","previewImageUrl":"https://b"}' }),
    ).toMatchObject({ mode: 'image', imageUrl: 'https://a', previewUrl: 'https://b' });
  });
});

describe('画面', () => {
  const props: Props = {
    rules: [
      {
        id: 'ar-1',
        keyword: '営業時間',
        matchType: 'contains',
        responseType: 'text',
        responseContent: 'x',
        templateId: 'gone-template-id',
        lineAccountId: 'a1',
        isActive: true,
        createdAt: '2026-11-01T10:00:00.000',
        effectiveAccounts: [
          { accountId: 'a1', accountName: '本店', status: 'reply', via: 'inline' },
          { accountId: 'a2', accountName: '支店', status: 'not_applicable', via: null },
          { accountId: 'a3', accountName: '別館', status: 'reply', via: 'automation' },
        ],
      },
    ],
    templates: [],
    loadFailed: false,
    canManage: true,
    accountName: '本店',
  };

  it('h1 は1つ、凡例と適用アカウントを文字で、未知のテンプレートを出す', () => {
    const { root } = ssrPage(<AutoRepliesPage {...props} />, { path: '/admin/auto-replies' });
    const h = headings(root);
    expect(h.h1).toEqual(['自動返信ルール']);
    expect(headingOrderOk(h.levels)).toBe(true);
    expect(root.textContent).toContain('適用アカウントの表示');
    const table = root.querySelector('table')!;
    expect(table.textContent).toContain('本店：返信あり');
    expect(table.textContent).toContain('支店：適用外');
    expect(table.textContent).toContain('別館：返信あり（オートメーション経由）');
    expect(table.textContent).toContain('未知 gone-t');
    expect(table.textContent).toContain('包含');
    expect(root.querySelector('button[aria-label="「営業時間」を削除"]')).not.toBeNull();
  });

  it('staff には作成・編集・削除を出さない', () => {
    const { root } = ssrPage(<AutoRepliesPage {...props} canManage={false} />, { path: '/admin/auto-replies' });
    expect(root.textContent).not.toContain('新規ルール');
    expect(root.querySelector('button[aria-label="「営業時間」を削除"]')).toBeNull();
  });

  it('空と失敗', () => {
    expect(ssrPage(<AutoRepliesPage {...props} rules={[]} />).root.textContent).toContain('自動返信ルールがありません');
    const failed = ssrPage(<AutoRepliesPage {...props} rules={[]} loadFailed />).root;
    expect(failed.querySelector('[role="alert"]')!.textContent).toContain('読み込みに失敗しました');
  });
});
