// /admin/templates の loader と action（認証、絞り込み、入力の誤り、保存、削除）と、一覧と詳細の表示。
import '../happy';
import { autoReplies, automations, scenarioSteps, scenarios, templates } from '@schema';
import { eq } from 'void/db';
import { describe, expect, it } from 'vite-plus/test';
import * as page from '../../../pages/admin/templates/index.server';
import TemplatesPage from '../../../pages/admin/templates/index';
import { TemplateDetailDialog } from '../../../src/ui/delivery/templates/TemplateDetailDialog';
import { createStaff, testDb } from '../../helpers';
import { ssr } from '../dom';
import { callPage, loadProps } from './page-app';

const now = '2026-11-26T10:00:00.000+09:00';
const flex = JSON.stringify({ type: 'bubble', body: { type: 'box', layout: 'vertical', contents: [{ type: 'text', text: '案内' }] } });

async function seed() {
  await testDb()
    .insert(templates)
    .values([
      { id: 't-text', name: '挨拶', category: 'general', messageType: 'text', messageContent: 'こんにちは', createdAt: now, updatedAt: now },
      { id: 't-flex', name: 'カード', category: 'campaign', messageType: 'flex', messageContent: flex, createdAt: now, updatedAt: now },
      { id: 't-image', name: '画像', category: 'general', messageType: 'image', messageContent: '{"originalContentUrl":"https://example.com/a.png","previewImageUrl":"https://example.com/a.png"}', createdAt: now, updatedAt: now },
    ]);
  await testDb().insert(autoReplies).values({ id: 'ar1', keyword: '料金', matchType: 'contains', responseContent: '', templateId: 't-text' });
  await testDb().insert(scenarios).values({ id: 'sc1', name: '歓迎', triggerType: 'friend_add', createdAt: now, updatedAt: now });
  await testDb().insert(scenarioSteps).values({ id: 'st1', scenarioId: 'sc1', stepOrder: 2, messageType: 'text', messageContent: 'x', templateId: 't-text' });
}

describe('/admin/templates loader', () => {
  it('未ログインは /admin/login へ転送する', async () => {
    const res = await callPage(page, 'GET', '/admin/templates');
    expect(res.status).toBe(302);
  });

  it('絞り込みを URL の filter で受ける。アカウントでは絞らない', async () => {
    await seed();
    const staff = await createStaff({ role: 'staff' });
    const opts = { apiKey: staff.apiKey, accountId: 'other' };
    expect((await loadProps(page, '/admin/templates', opts)).templates).toHaveLength(3);
    expect((await loadProps(page, '/admin/templates?filter=text', opts)).templates.map((t: { id: string }) => t.id)).toEqual(['t-text']);
    expect((await loadProps(page, '/admin/templates?filter=flex', opts)).templates.map((t: { id: string }) => t.id)).toEqual(['t-flex']);
    expect((await loadProps(page, '/admin/templates?filter=unused', opts)).templates.map((t: { id: string }) => t.id).sort()).toEqual(['t-flex', 't-image']);
    expect((await loadProps(page, '/admin/templates?filter=bogus', opts)).filter).toBe('all');
  });

  it('viewer.canManage は owner・admin だけ true', async () => {
    for (const [role, canManage] of [['owner', true], ['admin', true], ['staff', false]] as const) {
      const staff = await createStaff({ role });
      expect((await loadProps(page, '/admin/templates', { apiKey: staff.apiKey })).viewer).toEqual({ role, canManage });
    }
  });

  it('id を渡すと使用箇所つきの詳細を返す。無ければ誤りの文', async () => {
    await seed();
    const staff = await createStaff({ role: 'staff' });
    const props = await loadProps(page, '/admin/templates?id=t-text', { apiKey: staff.apiKey });
    expect(props.detail.usedBy.autoReplies).toHaveLength(1);
    expect(props.detail.scenarioSteps).toEqual([expect.objectContaining({ scenarioName: '歓迎', stepOrder: 2 })]);
    const missing = await loadProps(page, '/admin/templates?id=nope', { apiKey: staff.apiKey });
    expect(missing.detail).toBeNull();
    expect(missing.detailError).toMatch(/見つかりませんでした/);
  });
});

describe('/admin/templates actions', () => {
  it('admin は作成できる。作成すると詳細へ転送する', async () => {
    const staff = await createStaff({ role: 'admin' });
    const res = await callPage(page, 'POST', '/admin/templates?create', {
      apiKey: staff.apiKey,
      json: { name: ' 新しい案内 ', messageType: 'text', messageContent: '本文', filter: 'text' },
    });
    expect(res.status).toBe(303);
    const url = new URL(res.headers.get('location')!, 'https://x');
    expect(url.searchParams.get('filter')).toBe('text');
    const [row] = await testDb().select().from(templates).where(eq(templates.id, url.searchParams.get('id')!));
    expect(row).toMatchObject({ name: '新しい案内', category: 'general', messageType: 'text' });
  });

  it('staff は閲覧だけ。作成・更新・削除・画像の置き場は 403 で何も変えない', async () => {
    await seed();
    const staff = await createStaff({ role: 'staff' });
    const post = (name: string, json: unknown) => callPage(page, 'POST', `/admin/templates?${name}`, { apiKey: staff.apiKey, json });
    const denied = await post('create', { name: '新規', messageType: 'text', messageContent: 'a' });
    expect(denied.status).toBe(403);
    expect(denied.json().error).toBe('この操作にはowner権限が必要です');
    expect((await post('update', { id: 't-text', name: '改名' })).status).toBe(403);
    expect((await post('delete', { id: 't-image' })).status).toBe(403);
    expect((await post('uploadImage', {})).status).toBe(403);
    expect(await testDb().select().from(templates)).toHaveLength(3);
    expect((await testDb().select().from(templates).where(eq(templates.id, 't-text')))[0]!.name).toBe('挨拶');
    // 閲覧（loader）は staff も通る
    expect((await loadProps(page, '/admin/templates', { apiKey: staff.apiKey })).templates).toHaveLength(3);
  });

  it('owner も作成と削除ができる', async () => {
    await seed();
    const owner = await createStaff({ role: 'owner' });
    const post = (name: string, json: unknown) => callPage(page, 'POST', `/admin/templates?${name}`, { apiKey: owner.apiKey, json });
    expect((await post('create', { name: '新規', messageType: 'text', messageContent: 'a' })).status).toBe(303);
    expect((await post('delete', { id: 't-image' })).status).toBe(303);
  });

  it('入力の誤りは日本語の 400', async () => {
    const staff = await createStaff({ role: 'admin' });
    const call = (json: unknown) => callPage(page, 'POST', '/admin/templates?create', { apiKey: staff.apiKey, json });
    expect((await call({ name: '', messageType: 'text', messageContent: 'a' })).json().error).toBe('テンプレート名を入力してください。');
    expect((await call({ name: 'a', messageType: 'x', messageContent: 'a' })).status).toBe(400);
    expect((await call({ name: 'a', messageType: 'flex', messageContent: '{oops' })).json().error).toMatch(/JSON が不正/);
    expect((await call({ name: 'a', messageType: 'image', messageContent: '{"originalContentUrl":"http://x"}' })).json().error).toMatch(/https/);
    expect(await testDb().select().from(templates)).toHaveLength(0);
  });

  it('カルーセルを作れる', async () => {
    const staff = await createStaff({ role: 'admin' });
    const content = JSON.stringify({ type: 'carousel', contents: [JSON.parse(flex)] });
    const res = await callPage(page, 'POST', '/admin/templates?create', { apiKey: staff.apiKey, json: { name: 'c', messageType: 'carousel', messageContent: content } });
    expect(res.status).toBe(303);
  });

  it('更新は送った項目だけを変え、壊れた JSON は保存しない', async () => {
    await seed();
    const staff = await createStaff({ role: 'admin' });
    const ok = await callPage(page, 'POST', '/admin/templates?update', { apiKey: staff.apiKey, json: { id: 't-text', name: '新しい挨拶' } });
    expect(ok.status).toBe(200);
    const [row] = await testDb().select().from(templates).where(eq(templates.id, 't-text'));
    expect(row).toMatchObject({ name: '新しい挨拶', messageContent: 'こんにちは' });
    const bad = await callPage(page, 'POST', '/admin/templates?update', { apiKey: staff.apiKey, json: { id: 't-flex', messageContent: '{oops' } });
    expect(bad.status).toBe(400);
    expect((await testDb().select().from(templates).where(eq(templates.id, 't-flex')))[0]!.messageContent).toBe(flex);
    expect((await callPage(page, 'POST', '/admin/templates?update', { apiKey: staff.apiKey, json: { id: 't-text' } })).status).toBe(400);
  });

  it('削除する。オートメーションが参照していれば 409 と日本語の文', async () => {
    await seed();
    const staff = await createStaff({ role: 'admin' });
    const del = await callPage(page, 'POST', '/admin/templates?delete', { apiKey: staff.apiKey, json: { id: 't-image' } });
    expect(del.status).toBe(303);
    expect(await testDb().select().from(templates).where(eq(templates.id, 't-image'))).toHaveLength(0);

    await testDb().insert(automations).values({ id: 'au1', name: '歓迎', eventType: 'friend_add', actions: JSON.stringify([{ type: 'send_template', params: { template_id: 't-flex' } }]) });
    const refused = await callPage(page, 'POST', '/admin/templates?delete', { apiKey: staff.apiKey, json: { id: 't-flex' } });
    expect(refused.status).toBe(409);
    // 参照しているオートメーションを名前で挙げ、先に参照を外すよう文で伝える
    expect(refused.json().error).toBe('オートメーション 1 件（「歓迎」）がこのテンプレートを参照しているため、削除できません。先に参照を外してください。');
    expect(await testDb().select().from(templates).where(eq(templates.id, 't-flex'))).toHaveLength(1);
  });

  it('参照しているオートメーションが6件以上なら、5件を名前で挙げて「ほか N 件」', async () => {
    await seed();
    const admin = await createStaff({ role: 'admin' });
    const actions = JSON.stringify([{ type: 'send_template', params: { template_id: 't-flex' } }]);
    await testDb().insert(automations).values(Array.from({ length: 7 }, (_, i) => ({ id: `au${i}`, name: `自動${i}`, eventType: 'friend_add', actions })));
    const refused = await callPage(page, 'POST', '/admin/templates?delete', { apiKey: admin.apiKey, json: { id: 't-flex' } });
    expect(refused.status).toBe(409);
    expect(refused.json().error).toMatch(/^オートメーション 7 件（.*「自動\d」ほか 2 件）/);
    expect(refused.json().error.match(/「自動\d」/g)).toHaveLength(5);
  });
});

const buttonLabels = (root: Element) => [...root.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim());
const WRITE_BUTTONS = ['新規テンプレート', '削除'];

describe('TemplatesPage', () => {
  const row = { id: 't1', name: '挨拶', category: 'general', messageType: 'text', messageContent: 'こんにちは', usageCount: 2, createdAt: now, updatedAt: now };
  const viewer = { role: 'staff' as const, canManage: false };
  const base = { viewer, account: null, filter: 'all' as const, totalCount: 1, detail: null, detailError: null };

  it('h1 は1つ。種類、使用数、絞り込みのリンクを出す', () => {
    const root = ssr(<TemplatesPage {...base} templates={[row]} />);
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(root.textContent).toContain('テキスト');
    expect(root.textContent).toContain('2 件');
    expect(root.textContent).toContain('すべての LINE アカウント');
    expect(root.querySelector('[aria-current="page"]')?.textContent).toBe('全て');
    expect(root.textContent).toContain('新規テンプレート');
  });

  it('権限の無い人には「閲覧のみ」を出し、新規作成と削除のボタンを出さない', () => {
    const root = ssr(<TemplatesPage {...base} templates={[row]} />);
    expect(root.textContent).toContain('閲覧のみ');
    expect(buttonLabels(root).filter((t) => WRITE_BUTTONS.includes(t))).toEqual([]);
    expect([...root.querySelectorAll('a')].some((a) => a.textContent?.trim() === '詳細')).toBe(true);
  });

  it('owner・admin には新規作成と削除のボタンを出す', () => {
    const root = ssr(<TemplatesPage {...base} viewer={{ role: 'admin', canManage: true }} templates={[row]} />);
    expect(root.textContent).not.toContain('閲覧のみ');
    expect(buttonLabels(root)).toEqual(expect.arrayContaining(WRITE_BUTTONS));
  });

  it('空のときは案内を出す', () => {
    const root = ssr(<TemplatesPage {...base} totalCount={0} templates={[]} />);
    expect(root.textContent).toContain('テンプレートがありません');
  });

  it('絞り込みで0件のときは別の文', () => {
    const root = ssr(<TemplatesPage {...base} filter="unused" templates={[]} />);
    expect(root.textContent).toContain('この条件に合うテンプレートはありません');
  });
});

describe('TemplateDetailDialog', () => {
  const noop = () => {};
  const run = (async () => null) as never;
  const detail = {
    id: 't1', name: '挨拶', category: 'general', messageType: 'text', messageContent: 'こんにちは', createdAt: now, updatedAt: now,
    usedBy: { autoReplies: [{ id: 'a', keyword: '料金', matchType: 'contains' }], automations: [{ id: 'u', name: '歓迎', eventType: 'friend_add' }] },
    scenarioSteps: [{ scenarioId: 'sc1', scenarioName: '歓迎シナリオ', stepId: 's', stepOrder: 2 }],
  };

  it('使用箇所へのリンクと一斉反映の注意を出す', () => {
    const root = ssr(<TemplateDetailDialog detail={detail} canManage onClose={noop} onRequestDelete={noop} run={run} pending={null} error={null} />);
    const hrefs = [...root.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(expect.arrayContaining(['/admin/auto-replies', '/admin/automations', '/admin/scenarios/detail?id=sc1']));
    expect(root.textContent).toContain('このテンプレートを修正すると、上記すべてに一斉反映されます。');
  });

  it('シナリオから使われていなければ一斉反映の注意を出さない', () => {
    const root = ssr(<TemplateDetailDialog detail={{ ...detail, scenarioSteps: [] }} canManage onClose={noop} onRequestDelete={noop} run={run} pending={null} error={null} />);
    expect(root.textContent).not.toContain('一斉反映');
  });

  it('権限の無い人には、編集の入力と保存・削除のボタンを出さず、使われている場所は見せる', () => {
    const root = ssr(<TemplateDetailDialog detail={detail} canManage={false} onClose={noop} onRequestDelete={noop} run={run} pending={null} error={null} />);
    const labels = [...root.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim());
    expect(labels).not.toContain('保存する');
    expect(labels).not.toContain('削除');
    expect(root.querySelector('input, textarea')).toBeNull();
    expect(root.textContent).toContain('使われている場所');
  });
});
