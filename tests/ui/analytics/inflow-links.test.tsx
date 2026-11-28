// /admin/inflow-links と /admin/inflow-links/detail: 認証、一覧の組み立てとアカウントでの絞り込み、
// 保存と削除の入力の誤り、展開する友だち、詳細の状態、画面の主要な表示。
import { entryRoutes, poolAccounts, refTracking, trackedLinks, trafficPools } from '@schema';
import { describe, expect, it } from 'vite-plus/test';
import { eq } from 'void/db';
import DetailPage from '../../../pages/admin/inflow-links/detail';
import { loader as detailLoader, type Props as DetailProps } from '../../../pages/admin/inflow-links/detail.server';
import InflowLinksPage from '../../../pages/admin/inflow-links/index';
import { actions, loader, type Props } from '../../../pages/admin/inflow-links/index.server';
import { filterRowsForAccount, mergeInflowRows, sortRowsByLatest } from '../../../src/server/acquisition/admin-views';
import { createFriend, createLineAccount, testDb } from '../../helpers';
import { callPage, staffWith } from './harness';
import { headingOrderOk, headings, ssrPage } from './render';

const T = '2026-11-01T09:00:00.000';

async function seed() {
  const a1 = await createLineAccount({ name: '本店' });
  const a2 = await createLineAccount({ name: '支店' });
  await testDb().insert(trafficPools).values([
    { id: 'pool-main', slug: 'main', name: 'メイン', activeAccountId: a1.id, createdAt: T, updatedAt: T },
    { id: 'pool-b', slug: 'b', name: '支店用', activeAccountId: a2.id, createdAt: T, updatedAt: T },
  ]);
  await testDb().insert(poolAccounts).values([
    { id: 'pa1', poolId: 'pool-main', lineAccountId: a1.id },
    { id: 'pa2', poolId: 'pool-b', lineAccountId: a2.id },
  ]);
  await testDb().insert(entryRoutes).values([
    // 流入あり（a1）
    { id: 'er-lp', refCode: 'lp', name: 'LP', poolId: 'pool-main', createdAt: T, updatedAt: T },
    // 流入なし、Pool 未設定 → main（a1 所属）
    { id: 'er-new', refCode: 'new', name: '新規', createdAt: T, updatedAt: T },
    // 流入なし、支店の Pool
    { id: 'er-b', refCode: 'flyer', name: 'チラシ', poolId: 'pool-b', createdAt: T, updatedAt: T },
    // 停止中で、同じ ref の有効な tracked_link がある → tracked_link を出す
    { id: 'er-off', refCode: 'tl1', name: '古い経路', isActive: 0, createdAt: T, updatedAt: T },
  ]);
  await testDb().insert(trackedLinks).values([
    { id: 'tl1', name: '計測リンク', originalUrl: 'https://example.com/', isActive: 1 },
    { id: 'tl-noinflow', name: '流入の無い計測', originalUrl: 'https://example.com/', isActive: 1 },
  ]);
  const f1 = await createFriend({ lineAccountId: a1.id, refCode: 'lp', displayName: '見本 一郎', createdAt: '2026-11-03T10:00:00.000' });
  await createFriend({ lineAccountId: a1.id, refCode: 'tl1', createdAt: '2026-11-05T10:00:00.000' });
  await createFriend({ lineAccountId: a1.id, refCode: 'ext', createdAt: '2026-11-10T10:00:00.000' });
  await createFriend({ lineAccountId: a2.id, refCode: 'ext2', createdAt: '2026-11-11T10:00:00.000' });
  await createFriend({ lineAccountId: a1.id });
  await testDb().insert(refTracking).values([
    { id: 'rt1', refCode: 'lp', friendId: f1.id, entryRouteId: 'er-lp', createdAt: '2026-11-03T09:59:00.000' },
    { id: 'rt2', refCode: 'lp', friendId: f1.id, entryRouteId: 'er-lp', createdAt: '2026-11-04T09:59:00.000' },
  ]);
  return { a1, a2, f1 };
}

describe('一覧の組み立て', () => {
  it('3種の行をまとめ、アカウントで絞り、最新追加の順に並べる', async () => {
    const { a1, a2 } = await seed();
    const one = await callPage<Props>(loader, { accountId: a1.id });
    expect(one.status).toBe(200);
    expect(one.props.rows.map((r) => [r.refCode, r.source])).toEqual([
      ['ext', 'orphan'],
      ['tl1', 'tracked_link'],
      ['lp', 'entry_route'],
      ['new', 'entry_route'],
    ]);
    expect(one.props.totals).toEqual({ totalFriends: 4, friendsWithRef: 3, friendsWithoutRef: 1, linkCount: 4 });
    expect(one.props.publicBase).toBe('https://linecast.test/r/');
    const two = await callPage<Props>(loader, { accountId: a2.id });
    expect(two.props.rows.map((r) => r.refCode)).toEqual(['ext2', 'flyer']);
    expect(two.props.totalRows).toBeGreaterThan(two.props.rows.length);
  });

  it('純粋な関数: 停止中の経路は有効な計測リンクに譲り、流入の無い計測リンクは出さない', () => {
    const rows = mergeInflowRows({
      routes: [
        { id: 'e', refCode: 'x', name: 'X', tagId: null, scenarioId: null, redirectUrl: null, poolId: null, introTemplateId: null, runAccountFriendAddScenarios: false, isActive: false, createdAt: T, updatedAt: T },
      ],
      trackedLinks: [
        { id: 'x', name: 'TL', scenarioId: null, isActive: true },
        { id: 'y', name: 'TL2', scenarioId: null, isActive: true },
      ],
      summary: { routes: [{ refCode: 'x', name: null, friendCount: 1, clickCount: 0, latestAt: T }], totalFriends: 1, friendsWithRef: 1, friendsWithoutRef: 0 },
    });
    expect(rows.map((r) => [r.refCode, r.source, r.runAccountFriendAddScenarios])).toEqual([['x', 'tracked_link', true]]);
    expect(filterRowsForAccount(rows, 'acc', [])).toHaveLength(1);
    expect(sortRowsByLatest([{ ...rows[0]!, stats: { friendCount: 0, clickCount: 0, latestAt: null } }, rows[0]!])[0]!.stats.latestAt).toBe(T);
  });

  it('?ref= で、その ref の選択中のアカウントの友だちを1人1行で返す', async () => {
    const { a1, a2, f1 } = await seed();
    const res = await callPage<Props>(loader, { accountId: a1.id, path: '/admin/inflow-links?ref=lp' });
    expect(res.props.expanded).toMatchObject({ refCode: 'lp', failed: false });
    expect(res.props.expanded!.friends.map((f) => f.id)).toEqual([f1.id]);
    const other = await callPage<Props>(loader, { accountId: a2.id, path: '/admin/inflow-links?ref=lp' });
    expect(other.props.expanded!.friends).toEqual([]);
  });

  it('ログインしていなければ /admin/login へ転送する', async () => {
    const res = await callPage(loader, { staff: 'none' });
    expect(res.status).toBe(302);
    expect(res.location).toBe('/admin/login');
  });
});

describe('actions', () => {
  const valid = { name: '春の LP', refCode: 'spring', tagId: '', poolId: '', scenarioId: '', introTemplateId: '', runAccountFriendAddScenarios: true };

  it('保存: 必須と ref_code の形の誤りを日本語で欄ごとに返す', async () => {
    const res = await callPage(actions.save, { method: 'POST', json: { ...valid, name: ' ', refCode: 'a b' } });
    expect(res.status).toBe(422);
    expect(res.errors.name).toBe('名前を入力してください');
    expect(res.errors.refCode).toBe('ref_code に空白と / ? # % \\ は使えません');
  });

  it('保存: 予約済みの ref と重複する ref は ref_code の欄の誤り', async () => {
    const reserved = await callPage(actions.save, { method: 'POST', json: { ...valid, refCode: 'dashboard' } });
    expect(reserved.status).toBe(422);
    expect(reserved.errors.refCode).toContain('予約済み');
    expect((await callPage(actions.save, { method: 'POST', json: valid })).ok).toBe(true);
    const dup = await callPage(actions.save, { method: 'POST', json: valid });
    expect(dup.status).toBe(422);
    expect(dup.errors.refCode).toBe('この ref_code は既に使われています。別の ref_code にしてください。');
  });

  it('保存: staff でも作成と編集ができる。空の選択は null、isActive は変えない', async () => {
    const staff = await staffWith('staff');
    expect((await callPage(actions.save, { method: 'POST', staff, json: valid })).ok).toBe(true);
    const [row] = await testDb().select().from(entryRoutes).where(eq(entryRoutes.refCode, 'spring'));
    expect(row).toMatchObject({ tagId: null, poolId: null, runAccountFriendAddScenarios: 1, isActive: 1 });
    await testDb().update(entryRoutes).set({ isActive: 0 }).where(eq(entryRoutes.id, row!.id));
    const edit = await callPage(actions.save, { method: 'POST', staff, json: { ...valid, id: row!.id, name: '改名', runAccountFriendAddScenarios: false } });
    expect(edit.ok).toBe(true);
    const [after] = await testDb().select().from(entryRoutes).where(eq(entryRoutes.id, row!.id));
    expect(after).toMatchObject({ name: '改名', runAccountFriendAddScenarios: 0, isActive: 0 });
  });

  it('保存: 無い id の編集は 404 の文', async () => {
    const res = await callPage(actions.save, { method: 'POST', json: { ...valid, id: 'nope' } });
    expect(res.status).toBe(404);
    expect(res.message).toContain('見つかりません');
  });

  it('削除: 経路を消す。ログインが要る', async () => {
    await seed();
    expect((await callPage(actions.delete, { method: 'POST', staff: 'none', json: { id: 'er-lp' } })).status).toBe(303);
    expect((await callPage(actions.delete, { method: 'POST', staff: await staffWith('staff'), json: { id: 'er-lp' } })).ok).toBe(true);
    expect(await testDb().select().from(entryRoutes).where(eq(entryRoutes.id, 'er-lp'))).toHaveLength(0);
  });
});

describe('詳細の loader', () => {
  it('id が無ければ 400、無い id は 404', async () => {
    expect((await callPage<DetailProps>(detailLoader, { path: '/admin/inflow-links/detail' })).props.state).toBe('missing');
    const nf = await callPage<DetailProps>(detailLoader, { path: '/admin/inflow-links/detail?id=nope' });
    expect(nf.props.state).toBe('notFound');
  });

  it('ファネルと公開 URL を返す', async () => {
    await seed();
    const res = await callPage<DetailProps>(detailLoader, { path: '/admin/inflow-links/detail?id=er-lp' });
    expect(res.props.state).toBe('ok');
    expect(res.props.funnel).toEqual({ click_count: 2, friend_add_count: 1, form_submission_count: 0, cv_count: 0 });
    expect(res.props.publicUrl).toBe('https://linecast.test/r/lp');
  });
});

describe('画面', () => {
  const base: Props = {
    rows: [
      {
        source: 'entry_route',
        entryRouteId: 'er-lp',
        refCode: 'lp',
        name: '春の LP',
        poolId: 'p',
        tagId: 't',
        scenarioId: null,
        introTemplateId: null,
        runAccountFriendAddScenarios: false,
        isActive: true,
        stats: { friendCount: 3, clickCount: 5, latestAt: '2026-11-20T10:00:00.000' },
      },
      {
        source: 'orphan',
        entryRouteId: null,
        refCode: 'ext',
        name: null,
        poolId: null,
        tagId: null,
        scenarioId: null,
        introTemplateId: null,
        runAccountFriendAddScenarios: null,
        isActive: true,
        stats: { friendCount: 1, clickCount: 0, latestAt: null },
      },
    ],
    totalRows: 3,
    totals: { totalFriends: 10, friendsWithRef: 4, friendsWithoutRef: 6, linkCount: 2 },
    pools: [{ id: 'p', name: 'メイン', slug: 'main', members: [] }],
    options: { tags: [{ id: 't', name: '予約あり', color: '#3B82F6' }], scenarios: [], templates: [] },
    optionsFailed: false,
    publicBase: 'https://linecast.test/r/',
    expanded: null,
    loadFailed: false,
  };

  it('h1 は1つ、見出しの順は飛ばない。行の種類・操作・件数の表示', () => {
    const { root } = ssrPage(<InflowLinksPage {...base} />, { path: '/admin/inflow-links' });
    const h = headings(root);
    expect(h.h1).toEqual(['リファラルリンク']);
    expect(headingOrderOk(h.levels)).toBe(true);
    const table = root.querySelector('table')!;
    expect(table.textContent).toContain('上書き');
    expect(table.textContent).toContain('(未登録)');
    expect(table.textContent).toContain('予約あり');
    expect(root.querySelector('a[href="/admin/inflow-links/detail?id=er-lp"]')).not.toBeNull();
    expect(table.textContent).toContain('登録');
    expect(root.textContent).toContain('2 リンク（全 3 件中、選択中のアカウントの分）');
  });

  it('展開した友だちはチャットへのリンク、空と失敗の文', () => {
    const withFriends = ssrPage(
      <InflowLinksPage {...base} expanded={{ refCode: 'lp', failed: false, friends: [{ id: 'f1', displayName: '見本 一郎', trackedAt: null }] }} />,
      { path: '/admin/inflow-links', query: 'ref=lp' },
    ).root;
    expect(withFriends.querySelector('a[href="/admin/chats?friend=f1"]')!.textContent).toBe('見本 一郎');
    expect(withFriends.textContent).toContain('「春の LP」から追加した友だち（1人）');
    const empty = ssrPage(<InflowLinksPage {...base} expanded={{ refCode: 'lp', failed: false, friends: [] }} />, { path: '/admin/inflow-links' }).root;
    expect(empty.textContent).toContain('この ref から追加した友だちはまだいません');
  });

  it('空と失敗', () => {
    const empty = ssrPage(<InflowLinksPage {...base} rows={[]} totalRows={0} />, { path: '/admin/inflow-links' }).root;
    expect(empty.textContent).toContain('リファラルリンクがありません');
    expect(empty.textContent).toContain('「新規リンク」から作成してください。');
    const filtered = ssrPage(<InflowLinksPage {...base} rows={[]} totalRows={2} />, { path: '/admin/inflow-links' }).root;
    expect(filtered.textContent).toContain('選択中のアカウントに紐づくリファラルリンクはありません。');
    const failed = ssrPage(<InflowLinksPage {...base} loadFailed />, { path: '/admin/inflow-links' }).root;
    expect(failed.querySelector('[role="alert"]')!.textContent).toContain('リンクを読み込めませんでした');
  });

  it('詳細: ファネルの前段比と公開 URL、ファネルが読めなければ欄を出さない、見つからない', () => {
    const route = {
      id: 'er-lp', refCode: 'lp', name: '春の LP', tagId: null, scenarioId: null, redirectUrl: null, poolId: null,
      introTemplateId: null, runAccountFriendAddScenarios: true, isActive: true, createdAt: T, updatedAt: T,
    };
    const ok = ssrPage(
      <DetailPage state="ok" route={route} funnel={{ click_count: 10, friend_add_count: 4, form_submission_count: 2, cv_count: 1 }} publicUrl="https://linecast.test/r/lp" />,
      { path: '/admin/inflow-links/detail' },
    ).root;
    const h = headings(ok);
    expect(h.h1).toEqual(['春の LP']);
    expect(headingOrderOk(h.levels)).toBe(true);
    expect(ok.textContent).toContain('前段比 40.0%');
    expect(ok.querySelector('input[readonly]')!.getAttribute('value')).toBe('https://linecast.test/r/lp');
    expect(ok.querySelector('table')).not.toBeNull();
    const noFunnel = ssrPage(<DetailPage state="ok" route={route} funnel={null} publicUrl="https://linecast.test/r/lp" />, { path: '/admin/inflow-links/detail' }).root;
    expect(noFunnel.querySelector('#funnel-title')).toBeNull();
    expect(noFunnel.textContent).toContain('公開 URL');
    const missing = ssrPage(<DetailPage state="missing" route={null} funnel={null} publicUrl={null} />, { path: '/admin/inflow-links/detail' }).root;
    expect(missing.textContent).toContain('id クエリパラメータが必要です');
    const nf = ssrPage(<DetailPage state="notFound" route={null} funnel={null} publicUrl={null} />, { path: '/admin/inflow-links/detail' }).root;
    expect(nf.textContent).toContain('リンクが見つかりません');
    expect(nf.querySelector('a[href="/admin/inflow-links"]')).not.toBeNull();
  });
});
