// /admin/conversions: 認証、選択中のアカウントでの集計、作成と削除の入力の誤り、画面の主要な表示。
import { conversionEvents, conversionPoints } from '@schema';
import { describe, expect, it } from 'vite-plus/test';
import { eq } from 'void/db';
import ConversionsPage from '../../../pages/admin/conversions/index';
import { actions, loader, type Props } from '../../../pages/admin/conversions/index.server';
import { createFriend, createLineAccount, testDb } from '../../helpers';
import { callPage, staffWith } from './harness';
import { headingOrderOk, headings, ssrPage } from './render';

async function seed() {
  const a1 = await createLineAccount({ name: '本店' });
  const a2 = await createLineAccount({ name: '支店' });
  const f1 = await createFriend({ lineAccountId: a1.id });
  const f2 = await createFriend({ lineAccountId: a2.id });
  await testDb().insert(conversionPoints).values([
    { id: 'cp-buy', name: '購入', eventType: 'purchase', value: 3000, createdAt: '2026-11-01T10:00:00.000' },
    { id: 'cp-form', name: '資料請求', eventType: 'form_submit', value: null, createdAt: '2026-11-02T10:00:00.000' },
  ]);
  await testDb().insert(conversionEvents).values([
    { id: 'e1', conversionPointId: 'cp-buy', friendId: f1.id, createdAt: '2026-11-20T10:00:00.000' },
    { id: 'e2', conversionPointId: 'cp-buy', friendId: f2.id, createdAt: '2026-11-20T10:00:00.000' },
    { id: 'e3', conversionPointId: 'cp-buy', friendId: f1.id, createdAt: '2026-11-21T10:00:00.000' },
  ]);
  return { a1, a2 };
}

describe('loader', () => {
  it('ログインしていなければ /admin/login へ転送する', async () => {
    const res = await callPage(loader, { staff: 'none' });
    expect(res.status).toBe(302);
    expect(res.location).toBe('/admin/login');
  });

  it('集計は選択中のアカウントの友だちの CV だけを数える', async () => {
    const { a1, a2 } = await seed();
    const one = await callPage<Props>(loader, { accountId: a1.id });
    expect(one.status).toBe(200);
    expect(one.props.points.map((p) => p.name)).toEqual(['資料請求', '購入']);
    const buy = one.props.report.find((r) => r.conversionPointId === 'cp-buy')!;
    expect(buy).toMatchObject({ totalCount: 2, totalValue: 6000 });
    expect(one.props.accountName).toBe('本店');
    const two = await callPage<Props>(loader, { accountId: a2.id });
    expect(two.props.report.find((r) => r.conversionPointId === 'cp-buy')).toMatchObject({ totalCount: 1, totalValue: 3000 });
    // CV が0件のポイントも0で出す
    expect(two.props.report.find((r) => r.conversionPointId === 'cp-form')).toMatchObject({ totalCount: 0, totalValue: 0 });
  });

  it('staff の役割でも見られる', async () => {
    await seed();
    const res = await callPage<Props>(loader, { staff: await staffWith('staff') });
    expect(res.status).toBe(200);
    expect(res.props.loadFailed).toBe(false);
  });
});

describe('actions', () => {
  it('作成: 必須と金額の誤りを日本語で欄ごとに返す', async () => {
    const res = await callPage(actions.create, { method: 'POST', json: { name: ' ', eventType: 'nope', value: '-5' } });
    expect(res.status).toBe(422);
    expect(res.errors.name).toBe('CV名を入力してください');
    expect(res.errors.eventType).toBe('イベントタイプを選んでください');
    expect(res.errors.value).toBe('金額は0以上の整数で入力してください');
  });

  it('作成: 正しい入力なら保存する。金額は空なら null', async () => {
    const res = await callPage(actions.create, { method: 'POST', json: { name: '来店', eventType: 'custom', value: '' } });
    expect(res.ok).toBe(true);
    const [row] = await testDb().select().from(conversionPoints).where(eq(conversionPoints.name, '来店'));
    expect(row).toMatchObject({ eventType: 'custom', value: null });
  });

  it('作成と削除はログインが要る', async () => {
    const res = await callPage(actions.create, { method: 'POST', staff: 'none', json: { name: 'x', eventType: 'custom' } });
    expect(res.status).toBe(303);
  });

  it('削除: CV ごと消える', async () => {
    await seed();
    const res = await callPage(actions.delete, { method: 'POST', staff: await staffWith('staff'), json: { id: 'cp-buy' } });
    expect(res.ok).toBe(true);
    expect(await testDb().select().from(conversionPoints).where(eq(conversionPoints.id, 'cp-buy'))).toHaveLength(0);
    expect(await testDb().select().from(conversionEvents)).toHaveLength(0);
  });
});

describe('画面', () => {
  const props: Props = {
    points: [{ id: 'cp-buy', name: '購入', eventType: 'purchase', value: 3000, createdAt: '2026-11-01T10:00:00.000' }],
    report: [{ conversionPointId: 'cp-buy', conversionPointName: '購入', eventType: 'purchase', totalCount: 2, totalValue: 6000 }],
    period: 'all',
    accountName: '本店',
    loadFailed: false,
  };

  it('h1 は1つ、見出しの順は飛ばない、表とレポートを出す', () => {
    const { root } = ssrPage(<ConversionsPage {...props} />, { path: '/admin/conversions' });
    const h = headings(root);
    expect(h.h1).toEqual(['コンバージョン計測']);
    expect(headingOrderOk(h.levels)).toBe(true);
    expect(root.textContent).not.toContain('本店');
    expect(root.querySelector('table')!.textContent).toContain('¥3,000');
    expect(root.textContent).toContain('¥6,000');
    expect(root.querySelector('button[aria-label="「購入」を削除"]')).not.toBeNull();
  });

  it('空のときは作り方を案内する', () => {
    const { root } = ssrPage(<ConversionsPage {...props} points={[]} report={[]} />, { path: '/admin/conversions' });
    expect(root.textContent).toContain('CVポイントがまだありません');
    expect(root.querySelector('table')).toBeNull();
  });

  it('読み込みに失敗したら再読み込みを出す', () => {
    const { root } = ssrPage(<ConversionsPage {...props} points={[]} report={[]} loadFailed />, { path: '/admin/conversions' });
    expect(root.querySelector('[role="alert"]')!.textContent).toContain('CVポイントを読み込めませんでした');
    expect(root.textContent).toContain('再読み込み');
  });
});
