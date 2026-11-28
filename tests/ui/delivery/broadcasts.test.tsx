// /admin/broadcasts の loader と action（認証、役割、入力の誤り、保存した条件での送信）と、画面の表示。
import '../happy';
import { broadcasts, friendTags, tags } from '@schema';
import { eq } from 'void/db';
import { describe, expect, it, vi } from 'vite-plus/test';
import BroadcastsPage from '../../../pages/admin/broadcasts/index';
import * as page from '../../../pages/admin/broadcasts/index.server';
import { createFriend, createLineAccount, createStaff, lineApi, testDb } from '../../helpers';
import { ssrPage } from '../analytics/render';
import { callPage, loadProps } from './page-app';

const TEXT = { title: 'お知らせ', messageType: 'text', messageContent: 'こんにちは', targetType: 'all' };

async function row(id: string) {
  return (await testDb().select().from(broadcasts).where(eq(broadcasts.id, id)))[0]!;
}

describe('/admin/broadcasts loader', () => {
  it('未ログインは /admin/login へ転送する', async () => {
    const res = await callPage(page, 'GET', '/admin/broadcasts');
    expect(res.status).toBe(302);
  });

  it('選択中のアカウントの配信と、そのアカウントを含む重複除外だけを返し、タブの件数を数える', async () => {
    const a = await createLineAccount();
    const b = await createLineAccount();
    const owner = await createStaff({ role: 'owner' });
    const db = testDb();
    await db.insert(broadcasts).values([
      { id: 'b1', title: 'A の配信', messageType: 'text', messageContent: 'x', lineAccountId: a.id },
      { id: 'b2', title: 'B の配信', messageType: 'text', messageContent: 'x', lineAccountId: b.id },
      { id: 'b3', title: '複数', messageType: 'text', messageContent: 'x', targetType: 'multi-account-dedup', accountIds: JSON.stringify([a.id, b.id]) },
    ]);
    const props = await loadProps(page, '/admin/broadcasts', { apiKey: owner.apiKey, accountId: a.id });
    expect(props.rows.map((r: { id: string }) => r.id).sort()).toEqual(['b1', 'b3']);
    expect(props.counts).toEqual({ all: 2, single: 1, dedup: 1 });
    const dedup = await loadProps(page, '/admin/broadcasts?tab=dedup', { apiKey: owner.apiKey, accountId: a.id });
    expect(dedup.rows.map((r: { id: string }) => r.id)).toEqual(['b3']);
  });

  it('詳細はタグを名前で返し、見つからなければ broadcast が null', async () => {
    const a = await createLineAccount();
    const owner = await createStaff({ role: 'owner' });
    await testDb().insert(tags).values({ id: 't1', name: '常連' });
    await testDb().insert(broadcasts).values({ id: 'b1', title: 'T', messageType: 'text', messageContent: 'x', targetType: 'tag', targetTagId: 't1', lineAccountId: a.id });
    const props = await loadProps(page, '/admin/broadcasts?id=b1', { apiKey: owner.apiKey, accountId: a.id });
    expect(props).toMatchObject({ kind: 'detail', targetTagName: '常連' });
    const none = await loadProps(page, '/admin/broadcasts?id=nope', { apiKey: owner.apiKey });
    expect(none.broadcast).toBeNull();
  });
});

describe('/admin/broadcasts actions', () => {
  it('作成は Idempotency の鍵が id になり、二重に送っても1件で、詳細へ転送する', async () => {
    const a = await createLineAccount();
    const staff = await createStaff({ role: 'staff' });
    const key = crypto.randomUUID();
    const opts = { apiKey: staff.apiKey, accountId: a.id, json: { ...TEXT, idempotencyKey: key } };
    const first = await callPage(page, 'POST', '/admin/broadcasts?create', opts);
    const second = await callPage(page, 'POST', '/admin/broadcasts?create', opts);
    expect(first.status).toBe(303);
    expect(second.status).toBe(303);
    expect(first.headers.get('location')).toBe(`/admin/broadcasts?id=${key}`);
    expect(await testDb().select().from(broadcasts)).toHaveLength(1);
    expect(await row(key)).toMatchObject({ lineAccountId: a.id, status: 'draft' });
  });

  it('入力の誤りは日本語の 400。staff の予約は 403', async () => {
    const a = await createLineAccount();
    const staff = await createStaff({ role: 'staff' });
    const o = { apiKey: staff.apiKey, accountId: a.id };
    const noTitle = await callPage(page, 'POST', '/admin/broadcasts?create', { ...o, json: { ...TEXT, title: ' ' } });
    expect(noTitle.status).toBe(400);
    expect(noTitle.json().error).toBe('配信タイトルを入力してください。');
    const noTag = await callPage(page, 'POST', '/admin/broadcasts?create', { ...o, json: { ...TEXT, targetType: 'tag' } });
    expect(noTag.json().error).toMatch(/タグ/);
    const noAccounts = await callPage(page, 'POST', '/admin/broadcasts?create', { ...o, json: { ...TEXT, targetType: 'multi-account-dedup' } });
    expect(noAccounts.json().error).toMatch(/アカウント/);
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const scheduled = await callPage(page, 'POST', '/admin/broadcasts?create', { ...o, json: { ...TEXT, scheduledAt: future } });
    expect(scheduled.status).toBe(403);
    const past = await callPage(page, 'POST', '/admin/broadcasts?create', { apiKey: (await createStaff({ role: 'admin' })).apiKey, accountId: a.id, json: { ...TEXT, scheduledAt: '2020-01-01T09:00:00+09:00' } });
    expect(past.status).toBe(400);
  });

  it('admin は予約して作成できる。重複除外は account_ids と優先順を保存する', async () => {
    const a = await createLineAccount();
    const b = await createLineAccount();
    const admin = await createStaff({ role: 'admin' });
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const s = await callPage(page, 'POST', '/admin/broadcasts?create', { apiKey: admin.apiKey, accountId: a.id, json: { ...TEXT, idempotencyKey: crypto.randomUUID(), scheduledAt: future } });
    expect(s.status).toBe(303);
    const d = await callPage(page, 'POST', '/admin/broadcasts?create', {
      apiKey: admin.apiKey,
      json: { ...TEXT, idempotencyKey: crypto.randomUUID(), targetType: 'multi-account-dedup', accountIds: [a.id, b.id], dedupPriority: [b.id, a.id] },
    });
    const id = new URL(d.headers.get('location')!, 'https://x').searchParams.get('id')!;
    expect(await row(id)).toMatchObject({ lineAccountId: null, accountIds: JSON.stringify([a.id, b.id]), dedupPriority: JSON.stringify([b.id, a.id]) });
  });

  it('dedupPreview と countSegment の結果を返す。countSegment は追従中だけを数える', async () => {
    const a = await createLineAccount();
    const owner = await createStaff({ role: 'owner' });
    await testDb().insert(tags).values({ id: 't1', name: 'VIP' });
    const f1 = await createFriend({ lineAccountId: a.id, isFollowing: 1 });
    const f2 = await createFriend({ lineAccountId: a.id, isFollowing: 0 });
    await testDb().insert(friendTags).values([{ friendId: f1.id, tagId: 't1' }, { friendId: f2.id, tagId: 't1' }]);
    const conditions = { operator: 'AND', rules: [{ type: 'tag_exists', value: 't1' }] };
    const c = await callPage(page, 'POST', '/admin/broadcasts?countSegment', { apiKey: owner.apiKey, json: { conditions, accountId: a.id } });
    expect(c.shared.deliveryResult).toEqual({ kind: 'segmentCount', count: 1 });
    const bad = await callPage(page, 'POST', '/admin/broadcasts?countSegment', { apiKey: owner.apiKey, json: { conditions: { operator: 'AND', rules: [{ type: 'x' }] } } });
    expect(bad.status).toBe(400);
    const p = await callPage(page, 'POST', '/admin/broadcasts?dedupPreview', { apiKey: owner.apiKey, json: { accountIds: [a.id], dedupPriority: [a.id] } });
    expect((p.shared.deliveryResult as { preview: { uniqueRecipients: number } }).preview.uniqueRecipients).toBe(1);
  });

  it('セグメント条件を保存し、送信は保存した条件の友だちだけに届ける', async () => {
    const a = await createLineAccount();
    const owner = await createStaff({ role: 'owner' });
    await testDb().insert(tags).values({ id: 't1', name: 'VIP' });
    const hit = await createFriend({ lineAccountId: a.id, isFollowing: 1 });
    await createFriend({ lineAccountId: a.id, isFollowing: 1 });
    await testDb().insert(friendTags).values({ friendId: hit.id, tagId: 't1' });
    await testDb().insert(broadcasts).values({ id: 'b1', title: 'T', messageType: 'text', messageContent: 'こんにちは', lineAccountId: a.id });
    const conditions = { operator: 'AND', rules: [{ type: 'tag_exists', value: 't1' }] };
    const o = { apiKey: owner.apiKey, accountId: a.id };
    expect((await callPage(page, 'POST', '/admin/broadcasts?saveSegment', { ...o, json: { id: 'b1', conditions } })).status).toBe(200);
    expect(JSON.parse((await row('b1')).segmentConditions!)).toEqual(conditions);
    expect((await callPage(page, 'POST', '/admin/broadcasts?send', { ...o, json: { id: 'b1' } })).status).toBe(200);
    await vi.waitFor(async () => expect((await row('b1')).status).toBe('sent'), { timeout: 3000 });
    const recipients = lineApi.calls('POST', '/v2/bot/message/multicast').flatMap((m) => m.json().to);
    expect(recipients).toEqual([hit.lineUserId]);
    const bad = await callPage(page, 'POST', '/admin/broadcasts?saveSegment', { ...o, json: { id: 'b1', conditions: { operator: 'AND', rules: [{ type: 'tag_exists' }] } } });
    expect(bad.status).toBe(400);
  });

  it('staff は送信できない（403）。送信済みの配信は削除できない（409）', async () => {
    const a = await createLineAccount();
    const staff = await createStaff({ role: 'staff' });
    await testDb().insert(broadcasts).values([
      { id: 'b1', title: 'T', messageType: 'text', messageContent: 'x', lineAccountId: a.id },
      { id: 'b2', title: 'S', messageType: 'text', messageContent: 'x', lineAccountId: a.id, status: 'sent' },
    ]);
    expect((await callPage(page, 'POST', '/admin/broadcasts?send', { apiKey: staff.apiKey, json: { id: 'b1' } })).status).toBe(403);
    expect((await callPage(page, 'POST', '/admin/broadcasts?delete', { apiKey: staff.apiKey, json: { id: 'b2' } })).status).toBe(409);
    expect((await callPage(page, 'POST', '/admin/broadcasts?delete', { apiKey: staff.apiKey, json: { id: 'b1' } })).status).toBe(200);
    expect(await testDb().select().from(broadcasts).where(eq(broadcasts.id, 'b1'))).toHaveLength(0);
  });

  it('テスト送信先が無ければ日本語の 400', async () => {
    const a = await createLineAccount();
    const staff = await createStaff({ role: 'staff' });
    await testDb().insert(broadcasts).values({ id: 'b1', title: 'T', messageType: 'text', messageContent: 'x', lineAccountId: a.id });
    const res = await callPage(page, 'POST', '/admin/broadcasts?testSend', { apiKey: staff.apiKey, json: { id: 'b1' } });
    expect(res.status).toBe(400);
    expect(res.json().error).toMatch(/テスト送信先/);
  });
});

const viewer = (canManage: boolean) => ({ role: canManage ? 'admin' : 'staff', canManage }) as never;
const base = {
  kind: 'list',
  accountId: 'a1',
  account: { id: 'a1', name: 'デモ' },
  tab: 'all',
  tags: [],
  events: [],
  accounts: [],
} as const;
const item = (over: Record<string, unknown>) => ({
  id: 'b1', title: '春のお知らせ', messageType: 'text', messageContent: 'x', targetType: 'all', targetTagId: null, targetTagName: null, status: 'sent',
  scheduledAt: null, sentAt: '2026-11-26T10:00:00', totalCount: 1, successCount: 1, lineRequestId: null, aggregationUnit: null, lineAccountId: 'a1',
  segmentConditions: null, accountIds: null, dedupPriority: null, failedAccountIds: null, trackLinks: true, lastError: null, createdAt: '', insight: null, ...over,
});

describe('BroadcastsPage', () => {
  it('一覧は h1 が1つ、タブに aria-current と件数、送信完了でも失敗があれば「要確認」を文字で出す', () => {
    const { root } = ssrPage(
      <BroadcastsPage {...(base as never)} viewer={viewer(false)} counts={{ all: 2, single: 2, dedup: 0 }} rows={[item({ lastError: '一部失敗' }), item({ id: 'b2', title: '下書き', status: 'draft' })] as never} />,
    );
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(root.querySelector('[aria-current="page"]')?.textContent).toBe('全部（2）');
    expect(root.textContent).toContain('要確認');
    expect(root.textContent).toContain('一部失敗');
    expect(root.textContent).toContain('下書き');
  });

  it('空のときは案内を出す', () => {
    const { root } = ssrPage(<BroadcastsPage {...(base as never)} viewer={viewer(true)} counts={{ all: 0, single: 0, dedup: 0 }} rows={[]} />);
    expect(root.textContent).toContain('配信がありません');
  });

  const detail = (status: string, canManage: boolean, over: Record<string, unknown> = {}) => ({
    kind: 'detail', viewer: viewer(canManage), account: null, id: 'b1', tags: [], targetTagName: null, accountLabels: { a1: 'デモ' },
    audience: { count: 12 }, insight: null, perAccount: null, testRecipients: [], broadcast: item({ status, ...over }),
  });

  it('詳細は staff に送信ボタンを出さず、送信できる人には人数つきで出す。送信先が無ければアカウント設定へ案内する', () => {
    const staff = ssrPage(<BroadcastsPage {...(detail('draft', false) as never)} />).root;
    expect(staff.textContent).not.toContain('この配信を送信する');
    expect(staff.textContent).toContain('テスト送信先が設定されていません');
    expect(staff.querySelector('a[href="/admin/accounts"]')).not.toBeNull();
    const admin = ssrPage(<BroadcastsPage {...(detail('draft', true) as never)} />).root;
    expect(admin.textContent).toContain('この配信を送信する（12 人）');
    expect(admin.querySelectorAll('h1')).toHaveLength(1);
  });

  it('予約済みには送信とテスト送信を出さない。送信中は進み具合を出す。見つからなければ案内', () => {
    const scheduled = ssrPage(<BroadcastsPage {...(detail('scheduled', true) as never)} />).root;
    expect(scheduled.textContent).not.toContain('この配信を送信する');
    expect(scheduled.textContent).not.toContain('テスト送信');
    const sending = ssrPage(<BroadcastsPage {...(detail('sending', true, { totalCount: 10, successCount: 4 }) as never)} />).root;
    expect(sending.querySelector('progress')).not.toBeNull();
    expect(sending.textContent).toContain('4 / 10 人（40%）');
    const missing = ssrPage(<BroadcastsPage {...({ ...detail('draft', true), broadcast: null } as never)} />).root;
    expect(missing.textContent).toContain('配信が見つかりません');
  });
});
