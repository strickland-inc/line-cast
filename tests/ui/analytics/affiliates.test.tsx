// /admin/affiliates: 認証、タブごとの読み込み、詳細とジャーニー、作成・編集・削除、成果承認の役割、画面の主要な表示。
import { affiliateLinks, affiliateOffers, affiliates, conversionEvents, conversionPoints, refTracking } from '@schema';
import { describe, expect, it } from 'vite-plus/test';
import { eq } from 'void/db';
import AffiliatesPage from '../../../pages/admin/affiliates/index';
import { actions, loader, type Props } from '../../../pages/admin/affiliates/index.server';
import { ensureDefaultMileageProgram } from '../../../src/server/mileage';
import { createFriend, createLineAccount, testDb } from '../../helpers';
import { callPage, staffWith } from './harness';
import { headingOrderOk, headings, ssrPage } from './render';

async function seed() {
  const account = await createLineAccount({ name: '本店' });
  const owner = await createFriend({ lineAccountId: account.id, displayName: '紹介 太郎' });
  const referred = await createFriend({ lineAccountId: account.id, displayName: '来店 花子', createdAt: '2026-11-03T11:00:00.000' });
  await ensureDefaultMileageProgram();
  await testDb().insert(affiliateOffers).values({ id: 'o1', name: '回数券紹介', rewardAmount: 3000, rewardMiles: 100, createdAt: '2026-11-01T00:00:00.000' });
  await testDb().insert(affiliates).values({ id: 'a1', name: '紹介 太郎', code: 'AAAA11', commissionRate: 10, friendId: owner.id, createdAt: '2026-11-01T00:00:00.000' });
  await testDb().insert(affiliateLinks).values([
    { id: 'l1', affiliateId: 'a1', refCode: 'REF001', offerId: 'o1', createdAt: '2026-11-01T00:00:00.000', clickCount: 5 },
    { id: 'l2', affiliateId: 'a1', refCode: 'REF002', createdAt: '2026-11-01T00:01:00.000' },
  ]);
  await testDb().insert(refTracking).values({ id: 'rt1', refCode: 'REF001', friendId: referred.id, createdAt: '2026-11-03T10:50:00.000' });
  await testDb().insert(conversionPoints).values({ id: 'cp1', name: '購入', eventType: 'purchase', value: 12000, createdAt: '2026-11-01T00:00:00.000' });
  await testDb().insert(conversionEvents).values({
    id: 'ce1',
    conversionPointId: 'cp1',
    friendId: referred.id,
    affiliateId: 'a1',
    attributedRefCode: 'REF001',
    approvalStatus: 'pending',
    createdAt: '2026-11-05T10:00:00.000',
  });
  return { account, owner, referred };
}

describe('loader', () => {
  it('ログインしていなければ /admin/login へ転送する', async () => {
    const res = await callPage(loader, { staff: 'none' });
    expect(res.status).toBe(302);
    expect(res.location).toBe('/admin/login');
  });

  it('既定のタブはアフィリエイター。売上・参考報酬（売上×率/100）を出し、ほかのタブの分は読まない', async () => {
    await seed();
    const res = await callPage<Props>(loader, { path: '/admin/affiliates' });
    expect(res.props.tab).toBe('affiliates');
    expect(res.props.affiliates).toHaveLength(1);
    expect(res.props.affiliates[0]).toMatchObject({ linkCount: 2, conversions: 1, revenue: 12000, estimatedReward: 1200, friendAdds: 1 });
    expect(res.props.offers).toEqual([]);
    expect(res.props.approvals).toEqual([]);
    expect(res.props.detail).toBeNull();
  });

  it('?open= で詳細（レポート・リンク・ジャーニー）を読み、リンク URL は要求の origin から組む', async () => {
    await seed();
    const res = await callPage<Props>(loader, { path: '/admin/affiliates?open=a1' });
    const detail = res.props.detail!;
    expect(detail.report).toMatchObject({ clicks: 1, friendAdds: 1, conversionsPending: 1 });
    expect(detail.links.map((l) => l.url)).toContain('https://linecast.test/r/REF001');
    expect(detail.journeys.items.map((j) => j.displayName)).toEqual(['来店 花子']);
    const missing = await callPage<Props>(loader, { path: '/admin/affiliates?open=nope' });
    expect(missing.props.detailMissing).toBe(true);
  });

  it('?friendSearch= で友だちの候補を出し、既にアフィリエイターの人は印を付ける', async () => {
    await seed();
    const res = await callPage<Props>(loader, { path: '/admin/affiliates?friendSearch=%E7%B4%B9%E4%BB%8B' });
    expect(res.props.friendCandidates).toEqual([expect.objectContaining({ displayName: '紹介 太郎', isAffiliate: true })]);
  });

  it('案件タブと成果承認タブ', async () => {
    await seed();
    const offers = await callPage<Props>(loader, { path: '/admin/affiliates?tab=offers' });
    expect(offers.props.offers.map((o) => o.name)).toEqual(['回数券紹介']);
    expect(offers.props.options.accounts.map((a) => a.name)).toContain('本店');
    const approvals = await callPage<Props>(loader, { path: '/admin/affiliates?tab=approvals', staff: await staffWith('staff') });
    expect(approvals.props.approvals.map((a) => a.eventId)).toEqual(['ce1']);
    expect(approvals.props.canManage).toBe(false);
    const rejected = await callPage<Props>(loader, { path: '/admin/affiliates?tab=approvals&status=rejected' });
    expect(rejected.props.approvals).toEqual([]);
  });
});

describe('actions', () => {
  it('作成: 友だちと報酬率の誤りを日本語で返す', async () => {
    const res = await callPage(actions.createAffiliate, { method: 'POST', json: { friendId: '', commissionRate: '-1' } });
    expect(res.status).toBe(422);
    expect(res.errors).toMatchObject({ friendId: '友だちを選択してください', commissionRate: '報酬率は0以上の数値で入力してください' });
  });

  it('作成: 初回リンクを発行して ?created= へ転送する。同じ友だちは 409 を日本語で', async () => {
    const { referred, owner } = await seed();
    const res = await callPage(actions.createAffiliate, { method: 'POST', json: { friendId: referred.id, commissionRate: '7.5' } });
    expect(res.status).toBe(303);
    const id = new URL(res.location!, 'https://x').searchParams.get('created')!;
    const [row] = await testDb().select().from(affiliates).where(eq(affiliates.id, id));
    expect(row).toMatchObject({ commissionRate: 7.5, friendId: referred.id });
    expect(await testDb().select().from(affiliateLinks).where(eq(affiliateLinks.affiliateId, id))).toHaveLength(1);
    const after = await callPage<Props>(loader, { path: `/admin/affiliates?created=${id}` });
    expect(after.props.created?.url).toMatch(/^https:\/\/linecast\.test\/r\//);
    const dup = await callPage(actions.createAffiliate, { method: 'POST', json: { friendId: owner.id } });
    expect(dup.status).toBe(409);
    expect(dup.message).toBe('この友だちは既にアフィリエイターです。');
  });

  it('編集: 名前・率・状態を変える。名前が空なら誤り', async () => {
    await seed();
    const bad = await callPage(actions.updateAffiliate, { method: 'POST', json: { id: 'a1', name: ' ', commissionRate: '5', isActive: true } });
    expect(bad.errors.name).toBe('名前を入力してください');
    const ok = await callPage(actions.updateAffiliate, {
      method: 'POST',
      staff: await staffWith('staff'),
      json: { id: 'a1', name: '紹介 次郎', commissionRate: '5', isActive: false },
    });
    expect(ok.ok).toBe(true);
    const [row] = await testDb().select().from(affiliates).where(eq(affiliates.id, 'a1'));
    expect(row).toMatchObject({ name: '紹介 次郎', commissionRate: 5, isActive: 0 });
  });

  it('削除: アフィリエイターはリンクごと消え、CV は残って紐付けだけ外れる', async () => {
    await seed();
    const res = await callPage(actions.deleteAffiliate, { method: 'POST', json: { id: 'a1' } });
    expect(res.status).toBe(303);
    expect(await testDb().select().from(affiliates)).toHaveLength(0);
    expect(await testDb().select().from(affiliateLinks)).toHaveLength(0);
    const [cv] = await testDb().select().from(conversionEvents);
    expect(cv!.affiliateId).toBeNull();
  });

  it('リンクの削除: 他人のリンクは 404、自分のリンクは消える', async () => {
    await seed();
    const wrong = await callPage(actions.deleteLink, { method: 'POST', json: { affiliateId: 'other', linkId: 'l2' } });
    expect(wrong.status).toBe(404);
    expect(wrong.message).toBe('このリンクは見つかりません。読み込み直してください。');
    const ok = await callPage(actions.deleteLink, { method: 'POST', json: { affiliateId: 'a1', linkId: 'l2' } });
    expect(ok.ok).toBe(true);
    expect((await testDb().select().from(affiliateLinks)).map((l) => l.id)).toEqual(['l1']);
  });

  it('案件: 作成の誤り、編集、削除（リンクは残し、案件の紐付けを外す）', async () => {
    await seed();
    const bad = await callPage(actions.createOffer, { method: 'POST', json: { name: '', rewardAmount: '1.5', rewardMiles: '-3' } });
    expect(bad.errors).toMatchObject({
      name: '案件名は必須です',
      rewardAmount: '報酬額は0以上の整数で入力してください',
      rewardMiles: '付与マイルは0以上の整数で入力してください',
    });
    const created = await callPage(actions.createOffer, { method: 'POST', json: { name: '新案件', rewardAmount: '', rewardMiles: '50' } });
    expect(created.ok).toBe(true);
    const updated = await callPage(actions.updateOffer, {
      method: 'POST',
      json: { id: 'o1', name: '回数券紹介（改）', rewardAmount: '4000', rewardMiles: '0', isActive: false },
    });
    expect(updated.ok).toBe(true);
    const [o1] = await testDb().select().from(affiliateOffers).where(eq(affiliateOffers.id, 'o1'));
    expect(o1).toMatchObject({ name: '回数券紹介（改）', rewardAmount: 4000, isActive: 0 });
    const del = await callPage(actions.deleteOffer, { method: 'POST', json: { id: 'o1' } });
    expect(del.ok).toBe(true);
    expect(await testDb().select().from(affiliateOffers).where(eq(affiliateOffers.id, 'o1'))).toHaveLength(0);
    const [l1] = await testDb().select().from(affiliateLinks).where(eq(affiliateLinks.id, 'l1'));
    expect(l1!.offerId).toBeNull();
  });

  it('成果の承認は owner・admin だけ。staff は 403', async () => {
    await seed();
    const denied = await callPage(actions.decide, { method: 'POST', staff: await staffWith('staff'), json: { eventId: 'ce1', status: 'approved' } });
    expect(denied.status).toBe(403);
    const ok = await callPage(actions.decide, { method: 'POST', staff: await staffWith('admin'), json: { eventId: 'ce1', status: 'rejected' } });
    expect(ok.ok).toBe(true);
    const [cv] = await testDb().select().from(conversionEvents);
    expect(cv!.approvalStatus).toBe('rejected');
    const missing = await callPage(actions.decide, { method: 'POST', json: { eventId: 'nope', status: 'approved' } });
    expect(missing.status).toBe(404);
  });
});

describe('画面', () => {
  const base: Props = {
    tab: 'affiliates',
    status: 'pending',
    openId: null,
    friendSearch: '',
    canManage: true,
    loadFailed: false,
    affiliates: [
      {
        id: 'a1',
        name: '紹介 太郎',
        code: 'AAAA11',
        commissionRate: 10,
        isActive: true,
        friendId: 'f1',
        createdAt: '2026-11-01T00:00:00.000',
        linkCount: 2,
        clicks: 3,
        friendAdds: 1,
        conversions: 1,
        revenue: 12000,
        estimatedReward: 1200,
      },
    ],
    detail: null,
    detailMissing: false,
    friendCandidates: [],
    created: null,
    offers: [],
    options: { accounts: [], tags: [], scenarios: [] },
    approvals: [],
  };

  it('h1 は1つ、見出しの順は飛ばない、タブは aria-current で示す', () => {
    const { root } = ssrPage(<AffiliatesPage {...base} />, { path: '/admin/affiliates' });
    const h = headings(root);
    expect(h.h1).toEqual(['アフィリエイト']);
    expect(headingOrderOk(h.levels)).toBe(true);
    expect(root.querySelector('nav[aria-label="アフィリエイトの表示"] [aria-current="page"]')!.textContent).toBe('アフィリエイター');
    expect(root.querySelector('table')!.textContent).toContain('¥1,200');
    expect(root.querySelector('button[aria-label="「紹介 太郎」を削除"]')).not.toBeNull();
  });

  it('成果承認: staff には承認・却下のボタンを出さない', () => {
    const approvals: Props['approvals'] = [
      {
        eventId: 'ce1',
        createdAt: '2026-11-05T10:00:00.000',
        friendId: 'f2',
        friendName: '来店 花子',
        affiliateId: 'a1',
        affiliateName: '紹介 太郎',
        offerName: null,
        conversionPointName: '購入',
        value: 12000,
        approvalStatus: 'pending',
        duplicateFlag: true,
      },
    ];
    const asStaff = ssrPage(<AffiliatesPage {...base} tab="approvals" approvals={approvals} canManage={false} />).root;
    expect(asStaff.querySelector('button[aria-label="来店 花子さんの成果を承認"]')).toBeNull();
    expect(asStaff.textContent).toContain('重複の疑い');
    const asAdmin = ssrPage(<AffiliatesPage {...base} tab="approvals" approvals={approvals} />).root;
    expect(asAdmin.querySelector('button[aria-label="来店 花子さんの成果を承認"]')).not.toBeNull();
  });

  it('空と失敗', () => {
    const empty = ssrPage(<AffiliatesPage {...base} affiliates={[]} />).root;
    expect(empty.textContent).toContain('アフィリエイターがまだ登録されていません');
    const offers = ssrPage(<AffiliatesPage {...base} tab="offers" />).root;
    expect(offers.textContent).toContain('案件がまだ登録されていません');
    const failed = ssrPage(<AffiliatesPage {...base} affiliates={[]} loadFailed />).root;
    expect(failed.querySelector('[role="alert"]')!.textContent).toContain('アフィリエイターを読み込めませんでした');
  });
});
