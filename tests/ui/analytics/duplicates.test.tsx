// /admin/duplicates: 認証、集計、再計算、画面の主要な表示（集計、ブレイクダウン、マトリックス、空と失敗）。
import { users } from '@schema';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import DuplicatesPage from '../../../pages/admin/duplicates/index';
import { actions, loader, type Props } from '../../../pages/admin/duplicates/index.server';
import { resetDuplicatesCache } from '../../../src/server/users';
import { createFriend, createLineAccount, testDb } from '../../helpers';
import { callPage, staffWith } from './harness';
import { headingOrderOk, headings, ssrPage } from './render';

beforeEach(() => resetDuplicatesCache());

async function seed() {
  const a1 = await createLineAccount({ name: '本店' });
  const a2 = await createLineAccount({ name: '支店' });
  await testDb().insert(users).values({ id: 'u1' });
  await createFriend({ lineAccountId: a1.id, userId: 'u1', isFollowing: 1 });
  await createFriend({ lineAccountId: a2.id, userId: 'u1', isFollowing: 1 });
  await createFriend({ lineAccountId: a1.id, isFollowing: 1 });
  return { a1, a2 };
}

describe('loader と action', () => {
  it('ログインしていなければ /admin/login へ転送する', async () => {
    const res = await callPage(loader, { staff: 'none' });
    expect(res.status).toBe(302);
  });

  it('全アカウント横断で数える（選択中のアカウントでは絞らない）', async () => {
    const { a2 } = await seed();
    const res = await callPage<Props>(loader, { accountId: a2.id, staff: await staffWith('staff') });
    expect(res.props.stats).toMatchObject({ totalFollowing: 3, uniquePeople: 2, friendDups: 1, wastedPerBroadcastYen: 3 });
    expect(res.props.stats!.perAccount).toHaveLength(2);
    expect(res.props.stats!.pairwiseOverlap).toHaveLength(2);
  });

  it('再計算は取り直す', async () => {
    await seed();
    await callPage(loader);
    await createFriend({ lineAccountId: (await createLineAccount({ name: '新店' })).id, isFollowing: 1 });
    expect((await callPage<Props>(loader)).props.stats!.totalFollowing).toBe(3);
    expect((await callPage(actions.refresh, { method: 'POST', staff: await staffWith('staff') })).ok).toBe(true);
    expect((await callPage<Props>(loader)).props.stats!.totalFollowing).toBe(4);
  });
});

describe('画面', () => {
  const stats = {
    totalFollowing: 3,
    uniquePeople: 2,
    friendDups: 1,
    duplicateGroups: 1,
    wastedPerBroadcastYen: 3,
    msgUnitYen: 3,
    perAccount: [
      { accountId: 'a1', accountName: '本店', friends: 2, dups: 1, dupRate: 0.5 },
      { accountId: 'a2', accountName: '支店', friends: 1, dups: 1, dupRate: 1 },
    ],
    pairwiseOverlap: [
      { fromAccountId: 'a1', toAccountId: 'a2', overlap: 1 },
      { fromAccountId: 'a2', toAccountId: 'a1', overlap: 1 },
    ],
    computedAt: '2026-11-26T01:00:00.000Z',
  };
  const props: Props = { stats, loadFailed: false, nowMs: Date.parse('2026-11-26T01:05:00.000Z') };

  it('h1 は1つ、集計・浪費・ブレイクダウン・マトリックス', () => {
    const { root } = ssrPage(<DuplicatesPage {...props} />, { path: '/admin/duplicates' });
    const h = headings(root);
    expect(h.h1).toEqual(['重複検出']);
    expect(headingOrderOk(h.levels)).toBe(true);
    const text = root.textContent!;
    expect(text).toContain('全アカウント横断');
    expect(text).toContain('月10本配信なら約 ¥30 の浪費です。');
    expect(text).toContain('5分前に計算');
    expect(text).toContain('¥3/通 換算');
    const tables = root.querySelectorAll('table');
    expect(tables).toHaveLength(2);
    expect(tables[0]!.textContent).toContain('50.0%');
    // 対角は「—」、列見出しと行見出しがある
    expect(tables[1]!.querySelectorAll('th[scope="col"]')).toHaveLength(3);
    expect(tables[1]!.querySelectorAll('th[scope="row"]')).toHaveLength(2);
    expect(tables[1]!.textContent).toContain('—');
    expect(tables[1]!.textContent).toContain('100.0%');
  });

  it('アカウントが1つならマトリックスを出さない。0なら空の案内', () => {
    const one = ssrPage(<DuplicatesPage {...props} stats={{ ...stats, perAccount: stats.perAccount.slice(0, 1) }} />, {
      path: '/admin/duplicates',
    }).root;
    expect(one.querySelectorAll('table')).toHaveLength(1);
    const none = ssrPage(<DuplicatesPage {...props} stats={{ ...stats, perAccount: [] }} />, { path: '/admin/duplicates' }).root;
    expect(none.textContent).toContain('アカウントが登録されていません');
  });

  it('失敗したら再読み込みを出す', () => {
    const { root } = ssrPage(<DuplicatesPage stats={null} loadFailed nowMs={0} />, { path: '/admin/duplicates' });
    expect(root.querySelector('[role="alert"]')!.textContent).toContain('集計を取得できませんでした');
  });
});
