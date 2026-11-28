// /admin/accounts の loader と action（認証、役割、入力の誤り、各操作）。
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import * as accountsPage from '../../../pages/admin/accounts/index.server';
import { createFriend, createLineAccount, createStaff, lineApi, testDb } from '../../helpers';
import { callPage, loadProps } from '../booking/page-app';

// Void の action は値を返さないと 204 になる。shared に置いた結果を読むため、成功の 204 だけ値なしに戻す
type Handler = (c: unknown) => unknown;
const page = {
  loader: accountsPage.loader as Handler,
  actions: Object.fromEntries(
    Object.entries(accountsPage.actions).map(([name, handler]) => [
      name,
      async (c: unknown) => {
        const out = await (handler as Handler)(c);
        return out instanceof Response && out.status < 300 ? undefined : out;
      },
    ]),
  ),
};

const URL_BASE = '/admin/accounts';
const act = (name: string) => `${URL_BASE}?${name}`;

async function accountRow(id: string) {
  const [row] = await testDb().all<Record<string, unknown>>(sql`SELECT * FROM line_accounts WHERE id = ${id}`);
  return row;
}

describe('/admin/accounts の loader', () => {
  it('未ログインは /admin/login へ、staff は 403', async () => {
    const anon = await callPage(page, 'GET', URL_BASE);
    expect(anon.status).toBe(302);
    const staff = await createStaff({ role: 'staff' });
    expect((await callPage(page, 'GET', URL_BASE, { apiKey: staff.apiKey })).status).toBe(403);
  });

  it('全アカウントを統計つきで出し、秘密を含めない。owner だけが登録と削除をできる', async () => {
    const admin = await createStaff({ role: 'admin' });
    const a = await createLineAccount({ channelAccessToken: 'secret-token-a', loginChannelSecret: 'login-secret' });
    const b = await createLineAccount({ isActive: 0 });
    await createFriend({ lineAccountId: a.id });
    lineApi.on('GET', '/v2/bot/info', { json: { displayName: 'Bot', basicId: '@bot' } });
    const props = await loadProps(page, URL_BASE, { apiKey: admin.apiKey, accountId: b.id });
    const ids = props.accounts.map((x: { id: string }) => x.id);
    expect(ids).toEqual(expect.arrayContaining([a.id, b.id]));
    const itemA = props.accounts.find((x: { id: string }) => x.id === a.id);
    expect(itemA.stats.friendCount).toBe(1);
    expect(itemA.hasLoginChannelSecret).toBe(true);
    expect(JSON.stringify(props)).not.toContain('secret-token-a');
    expect(JSON.stringify(props)).not.toContain('login-secret');
    expect(props.canManageAccounts).toBe(false);
    expect(props.canChangeCredentials).toBe(false);
    const owner = await createStaff({ role: 'owner' });
    const ownerProps = await loadProps(page, URL_BASE, { apiKey: owner.apiKey });
    expect(ownerProps.canManageAccounts).toBe(true);
  });
});

describe('/admin/accounts の登録・編集・削除', () => {
  const body = { name: '本店', channelId: '1650009999', channelAccessToken: 'tok', channelSecret: 'sec' };

  it('登録は owner だけ。結果は shared に id だけを置き、秘密を返さない', async () => {
    const admin = await createStaff({ role: 'admin' });
    expect((await callPage(page, 'POST', act('create'), { apiKey: admin.apiKey, json: body })).status).toBe(403);
    const owner = await createStaff({ role: 'owner' });
    lineApi.on('GET', '/v2/bot/followers/ids', { status: 403, json: {} });
    const res = await callPage(page, 'POST', act('create'), { apiKey: owner.apiKey, json: body });
    expect(res.status).toBe(200);
    const result = res.shared.accountsResult as { kind: string; id: string };
    expect(result.kind).toBe('created');
    expect(JSON.stringify(res.shared)).not.toContain('"tok"');
    expect((await accountRow(result.id))!.channel_access_token).toBe('tok');
  });

  it('必須の欠けと重複は文で断る', async () => {
    const owner = await createStaff({ role: 'owner' });
    const missing = await callPage(page, 'POST', act('create'), { apiKey: owner.apiKey, json: { ...body, channelSecret: '' } });
    expect(missing.status).toBe(400);
    expect(missing.text).toContain('Channel Secretを入力してください');
    await createLineAccount({ channelId: 'dup-1' });
    const dup = await callPage(page, 'POST', act('create'), { apiKey: owner.apiKey, json: { ...body, channelId: 'dup-1' } });
    expect(dup.status).toBe(409);
    expect(dup.json().error).toBe('この Channel ID は登録済みです');
    const pair = await callPage(page, 'POST', act('create'), { apiKey: owner.apiKey, json: { ...body, channelId: 'p-1', loginChannelId: '123' } });
    expect(pair.status).toBe(400);
    expect(pair.json().error).toContain('Channel Secret も入力してください');
  });

  it('編集: admin はメタ情報を変えられるが、トークンは owner だけ。Login の ID を消すと secret も消える', async () => {
    const admin = await createStaff({ role: 'admin' });
    const a = await createLineAccount({ loginChannelId: '111', loginChannelSecret: 'ls', liffId: 'liff-x' });
    const meta = await callPage(page, 'POST', act('update'), { apiKey: admin.apiKey, json: { id: a.id, name: '新しい名前', loginChannelId: '', liffId: '' } });
    expect(meta.status).toBeLessThan(300);
    const row = await accountRow(a.id);
    expect(row).toMatchObject({ name: '新しい名前', login_channel_id: null, login_channel_secret: null, liff_id: null });

    const denied = await callPage(page, 'POST', act('update'), { apiKey: admin.apiKey, json: { id: a.id, channelAccessToken: 'new' } });
    expect(denied.status).toBe(403);
    const owner = await createStaff({ role: 'owner' });
    const put = await callPage(page, 'POST', act('update'), { apiKey: owner.apiKey, json: { id: a.id, channelAccessToken: 'new', channelSecret: '' } });
    expect(put.status).toBeLessThan(300);
    const after = await accountRow(a.id);
    expect(after).toMatchObject({ channel_access_token: 'new', channel_secret: a.channelSecret });
  });

  it('有効と無効、国と役割（staff は 403）', async () => {
    const staff = await createStaff({ role: 'staff' });
    const admin = await createStaff({ role: 'admin' });
    const a = await createLineAccount();
    expect((await callPage(page, 'POST', act('setActive'), { apiKey: staff.apiKey, json: { id: a.id, isActive: false } })).status).toBe(403);
    expect((await callPage(page, 'POST', act('setActive'), { apiKey: admin.apiKey, json: { id: a.id, isActive: false } })).status).toBeLessThan(300);
    expect((await accountRow(a.id))!.is_active).toBe(0);
    await callPage(page, 'POST', act('settings'), { apiKey: admin.apiKey, json: { id: a.id, country: 'TH', role: 'プロモ' } });
    expect(await accountRow(a.id)).toMatchObject({ country: 'TH', role: 'プロモ' });
    await callPage(page, 'POST', act('settings'), { apiKey: admin.apiKey, json: { id: a.id, country: '', role: '' } });
    expect(await accountRow(a.id)).toMatchObject({ country: null, role: null });
  });

  it('削除は owner だけ。友だちが残っていれば 409 で日本語の理由', async () => {
    const admin = await createStaff({ role: 'admin' });
    const owner = await createStaff({ role: 'owner' });
    const a = await createLineAccount();
    expect((await callPage(page, 'POST', act('delete'), { apiKey: admin.apiKey, json: { id: a.id } })).status).toBe(403);
    await createFriend({ lineAccountId: a.id });
    const blocked = await callPage(page, 'POST', act('delete'), { apiKey: owner.apiKey, json: { id: a.id } });
    expect(blocked.status).toBe(409);
    expect(blocked.json().error).toContain('友だち 1件');
    const b = await createLineAccount();
    expect((await callPage(page, 'POST', act('delete'), { apiKey: owner.apiKey, json: { id: b.id } })).status).toBeLessThan(300);
    expect(await accountRow(b.id)).toBeUndefined();
  });

  it('並び順は ids の順に 0 から', async () => {
    const admin = await createStaff({ role: 'admin' });
    const a = await createLineAccount();
    const b = await createLineAccount();
    expect((await callPage(page, 'POST', act('order'), { apiKey: admin.apiKey, json: { ids: [b.id, a.id] } })).status).toBeLessThan(300);
    expect((await accountRow(b.id))!.display_order).toBe(0);
    expect((await accountRow(a.id))!.display_order).toBe(1);
    expect((await callPage(page, 'POST', act('order'), { apiKey: admin.apiKey, json: { ids: [] } })).status).toBe(400);
  });
});

describe('/admin/accounts の共通設定とテスト送信先', () => {
  it('短縮リンクのドメインは https だけ。末尾の / を外す。staff は 403', async () => {
    const staff = await createStaff({ role: 'staff' });
    const admin = await createStaff({ role: 'admin' });
    expect((await callPage(page, 'POST', act('linkBaseUrl'), { apiKey: staff.apiKey, json: { value: 'https://go.example.test' } })).status).toBe(403);
    const bad = await callPage(page, 'POST', act('trackedLinkBaseUrl'), { apiKey: admin.apiKey, json: { value: 'http://x.test' } });
    expect(bad.status).toBe(400);
    expect(bad.json().error).toBe('https:// で始まる URL を入力してください');
    await callPage(page, 'POST', act('linkBaseUrl'), { apiKey: admin.apiKey, json: { value: 'https://go.example.test/' } });
    const props = await loadProps(page, URL_BASE, { apiKey: admin.apiKey });
    expect(props.linkBaseUrl).toBe('https://go.example.test');
  });

  it('テスト送信先: そのアカウントの友だちだけを探して保存できる', async () => {
    const admin = await createStaff({ role: 'admin' });
    const a = await createLineAccount();
    const b = await createLineAccount();
    const mine = await createFriend({ lineAccountId: a.id, displayName: '架空 太郎' });
    const other = await createFriend({ lineAccountId: b.id, displayName: '架空 次郎' });
    const search = await callPage(page, 'POST', act('searchRecipients'), { apiKey: admin.apiKey, json: { accountId: a.id, q: '架空' } });
    expect((search.shared.accountsResult as { items: Array<{ id: string }> }).items.map((x) => x.id)).toEqual([mine.id]);
    const short = await callPage(page, 'POST', act('searchRecipients'), { apiKey: admin.apiKey, json: { accountId: a.id, q: '架' } });
    expect((short.shared.accountsResult as { items: unknown[] }).items).toEqual([]);

    const wrong = await callPage(page, 'POST', act('saveRecipients'), { apiKey: admin.apiKey, json: { accountId: a.id, friendIds: [other.id] } });
    expect(wrong.status).toBe(400);
    expect((await callPage(page, 'POST', act('saveRecipients'), { apiKey: admin.apiKey, json: { accountId: a.id, friendIds: [mine.id] } })).status).toBeLessThan(300);
    const props = await loadProps(page, URL_BASE, { apiKey: admin.apiKey });
    const item = props.accounts.find((x: { id: string }) => x.id === a.id);
    expect(item.testRecipients.map((r: { id: string }) => r.id)).toEqual([mine.id]);
  });
});

describe('/admin/accounts の既存友だちの移行', () => {
  it('確認 → 開始 → completed まで step。staff は 403、使えないアカウントは 409', async () => {
    const staff = await createStaff({ role: 'staff' });
    const admin = await createStaff({ role: 'admin' });
    const a = await createLineAccount();
    for (const name of ['importDetect', 'importStart', 'importStep']) {
      expect((await callPage(page, 'POST', act(name), { apiKey: staff.apiKey, json: { accountId: a.id } })).status).toBe(403);
    }
    lineApi.once('GET', '/v2/bot/followers/ids', { status: 403, json: {} });
    const unavailable = await callPage(page, 'POST', act('importDetect'), { apiKey: admin.apiKey, json: { accountId: a.id } });
    expect((unavailable.shared.accountsResult as { state: { capability: string } }).state.capability).toBe('unavailable');
    expect((await callPage(page, 'POST', act('importStart'), { apiKey: admin.apiKey, json: { accountId: a.id } })).status).toBe(409);

    lineApi.on('GET', '/v2/bot/followers/ids', { json: { userIds: [] } });
    await callPage(page, 'POST', act('importDetect'), { apiKey: admin.apiKey, json: { accountId: a.id } });
    const started = await callPage(page, 'POST', act('importStart'), { apiKey: admin.apiKey, json: { accountId: a.id } });
    expect((started.shared.accountsResult as { state: { phase: string } }).state.phase).toBe('importing_ids');
    let phase = '';
    for (let i = 0; i < 5 && phase !== 'completed'; i++) {
      const step = await callPage(page, 'POST', act('importStep'), { apiKey: admin.apiKey, json: { accountId: a.id } });
      expect(step.status).toBe(200);
      phase = (step.shared.accountsResult as { state: { phase: string } }).state.phase;
    }
    expect(phase).toBe('completed');
  });

  it('無いアカウントは 404 の文', async () => {
    const admin = await createStaff({ role: 'admin' });
    const res = await callPage(page, 'POST', act('importStep'), { apiKey: admin.apiKey, json: { accountId: 'nope' } });
    expect(res.status).toBe(404);
    expect(res.json().error).toBe('アカウントが見つかりません。画面を読み込み直してください');
  });
});
