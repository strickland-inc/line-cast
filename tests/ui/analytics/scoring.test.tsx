// /admin/scoring（マイル）: 認証、選択中のアカウントでの集計、ルールの変更の役割と入力の誤り、画面の主要な表示。
import { engagementEvents, mileageLedger, mileageRules } from '@schema';
import { describe, expect, it } from 'vite-plus/test';
import { eq } from 'void/db';
import ScoringPage from '../../../pages/admin/scoring/index';
import { actions, loader, type Props } from '../../../pages/admin/scoring/index.server';
import { ensureDefaultMileageProgram } from '../../../src/server/mileage/events';
import { commitmentLevel, ruleLimitText } from '../../../src/ui/analytics/scoring-labels';
import { createFriend, createLineAccount, testDb } from '../../helpers';
import { callPage, staffWith } from './harness';
import { headingOrderOk, headings, ssrPage } from './render';

const NOW = '2026-11-20T10:00:00.000';

async function seed() {
  await ensureDefaultMileageProgram();
  const a1 = await createLineAccount({ name: '本店' });
  const a2 = await createLineAccount({ name: '支店' });
  const f1 = await createFriend({ lineAccountId: a1.id, displayName: '見本 一郎' });
  const f2 = await createFriend({ lineAccountId: a2.id, displayName: '見本 二葉' });
  await testDb().insert(mileageRules).values({
    id: 'r1',
    programId: 'default',
    name: 'メッセージ',
    eventType: 'message_received',
    amount: 1,
    conditions: JSON.stringify({ dailyCapActions: 3 }),
    createdAt: NOW,
    updatedAt: NOW,
  });
  await testDb().insert(mileageLedger).values({
    id: 'l1',
    programId: 'default',
    beneficiaryFriendId: f1.id,
    entryType: 'grant',
    status: 'available',
    amount: 5,
    reason: 'x',
    source: 'line',
    idempotencyKey: 'l1',
    occurredAt: NOW,
    createdAt: NOW,
  });
  await testDb().insert(engagementEvents).values({
    id: 'e1',
    programId: 'default',
    idempotencyKey: 'e1',
    eventType: 'message_received',
    source: 'line',
    actorFriendId: f1.id,
    occurredAt: NOW,
    createdAt: NOW,
  });
  return { a1, a2, f1, f2 };
}

describe('loader', () => {
  it('ログインしていなければ /admin/login へ転送する', async () => {
    const res = await callPage(loader, { staff: 'none' });
    expect(res.status).toBe(302);
    expect(res.location).toBe('/admin/login');
  });

  it('サイドバーで選んだアカウントの友だちだけを数える', async () => {
    const { a1, a2 } = await seed();
    const one = await callPage<Props>(loader, { accountId: a1.id });
    expect(one.props.overview.summary).toMatchObject({ totalMembers: 1, totalAvailable: 5, totalActions: 1 });
    expect(one.props.overview.members[0]).toMatchObject({ displayName: '見本 一郎', available: 5, messageCount: 1 });
    expect(one.props.accountName).toBe('本店');
    const two = await callPage<Props>(loader, { accountId: a2.id });
    expect(two.props.overview.summary).toMatchObject({ totalMembers: 1, totalAvailable: 0 });
  });

  it('名前で検索し、50件ずつのページを読む', async () => {
    const { a1 } = await seed();
    const hit = await callPage<Props>(loader, { accountId: a1.id, path: '/admin/scoring?q=一郎' });
    expect(hit.props.q).toBe('一郎');
    expect(hit.props.overview.members).toHaveLength(1);
    const miss = await callPage<Props>(loader, { accountId: a1.id, path: '/admin/scoring?q=いない人&page=2' });
    expect(miss.props.overview.members).toHaveLength(0);
    expect(miss.props.page).toBe(2);
    expect(miss.props.pageSize).toBe(50);
  });

  it('ルールを変えられるのは owner・admin だけ（canManage）', async () => {
    await seed();
    expect((await callPage<Props>(loader, { staff: await staffWith('staff') })).props.canManage).toBe(false);
    expect((await callPage<Props>(loader, { staff: await staffWith('admin') })).props.canManage).toBe(true);
  });
});

describe('actions.updateRule', () => {
  it('staff は 403', async () => {
    await seed();
    const res = await callPage(actions.updateRule, { method: 'POST', staff: await staffWith('staff'), json: { id: 'r1', amount: 3 } });
    expect(res.status).toBe(403);
    const [row] = await testDb().select().from(mileageRules).where(eq(mileageRules.id, 'r1'));
    expect(row!.amount).toBe(1);
  });

  it('付与マイルは1以上の整数。誤りは日本語で欄に返す', async () => {
    await seed();
    for (const amount of [0, '1.5', '', 'abc']) {
      const res = await callPage(actions.updateRule, { method: 'POST', staff: await staffWith('admin'), json: { id: 'r1', amount } });
      expect(res.status).toBe(422);
      expect(res.errors.amount).toBe('付与マイルは1以上の整数で入力してください。');
    }
  });

  it('admin は付与マイルと有効・無効を変えられる', async () => {
    await seed();
    const admin = await staffWith('admin');
    expect((await callPage(actions.updateRule, { method: 'POST', staff: admin, json: { id: 'r1', amount: '4' } })).ok).toBe(true);
    expect((await callPage(actions.updateRule, { method: 'POST', staff: admin, json: { id: 'r1', isActive: false } })).ok).toBe(true);
    const [row] = await testDb().select().from(mileageRules).where(eq(mileageRules.id, 'r1'));
    expect(row).toMatchObject({ amount: 4, isActive: 0 });
  });

  it('無いルールは 404 の文', async () => {
    const res = await callPage(actions.updateRule, { method: 'POST', json: { id: 'none', amount: 2 } });
    expect(res.status).toBe(404);
    expect(res.message).toContain('ルールが見つかりません');
  });
});

describe('表記', () => {
  it('上限の説明とコミットの段階', () => {
    expect(ruleLimitText({ dailyCapActions: 3 })).toBe('1日3回まで');
    expect(ruleLimitText({ uniquePerSubjectPerDay: true, dailyCapActions: 5 })).toBe('同じリンクは1日1回・1日5件まで');
    expect(ruleLimitText({})).toBe('行動ごとに付与');
    expect(commitmentLevel(30, 0).label).toBe('コミット強');
    expect(commitmentLevel(0, 80).label).toBe('高アクション');
    expect(commitmentLevel(1, 0).label).toBe('アクティブ');
    expect(commitmentLevel(0, 0).label).toBe('これから');
  });
});

describe('画面', () => {
  const member = {
    identityKey: 'friend:f1',
    primaryFriendId: 'f1',
    displayName: '見本 一郎',
    pictureUrl: null,
    accountCount: 1,
    accountNames: ['本店'],
    available: 5,
    pending: 2,
    lifetimeEarned: 7,
    referralMiles: 0,
    qualityReferralCount: 0,
    actionCount: 1,
    messageCount: 1,
    linkClickCount: 0,
    formCount: 0,
    bookingCount: 0,
    webinarCount: 0,
    instagramCount: 0,
    followingDays: 12,
    unfollowCount: 0,
    lastActivityAt: NOW,
  };
  const props: Props = {
    overview: {
      summary: { totalMembers: 1, totalAvailable: 5, activeMembers30d: 1, totalActions: 1, queuedEvents: 0 },
      members: [member],
      pagination: { total: 1, limit: 50, offset: 0 },
    },
    rules: [
      {
        id: 'r1',
        name: 'メッセージ',
        eventType: 'message_received',
        source: null,
        amount: 1,
        initialStatus: 'available',
        conditions: { dailyCapActions: 3 },
        isActive: true,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
    loadFailed: false,
    q: '',
    page: 1,
    pageSize: 50,
    canManage: true,
    accountName: '本店',
  };

  it('h1 は1つ、見出しの順は飛ばない。集計・ルール・ランキングを出す', () => {
    const { root } = ssrPage(<ScoringPage {...props} />, { path: '/admin/scoring' });
    const h = headings(root);
    expect(h.h1).toEqual(['マイル']);
    expect(headingOrderOk(h.levels)).toBe(true);
    expect(root.textContent).toContain('選択中のアカウント「本店」');
    expect(root.querySelector('[role="switch"]')).not.toBeNull();
    expect(root.textContent).toContain('1日3回まで');
    expect(root.querySelector('table')!.textContent).toContain('保留 2');
  });

  it('staff にはルールを変える部品を出さず、値を文字で出す', () => {
    const { root } = ssrPage(<ScoringPage {...props} canManage={false} />, { path: '/admin/scoring' });
    expect(root.querySelector('[role="switch"]')).toBeNull();
    expect(root.querySelector('input[inputmode="numeric"]')).toBeNull();
    expect(root.textContent).toContain('1 mile');
    expect(root.textContent).toContain('オーナーか管理者だけ');
  });

  it('空と失敗', () => {
    const empty = ssrPage(<ScoringPage {...props} overview={{ ...props.overview, members: [] }} q="x" />, { path: '/admin/scoring' }).root;
    expect(empty.textContent).toContain('該当するユーザーがいません');
    const failed = ssrPage(<ScoringPage {...props} loadFailed />, { path: '/admin/scoring' }).root;
    expect(failed.querySelector('[role="alert"]')!.textContent).toContain('マイルデータを読み込めませんでした');
  });
});
