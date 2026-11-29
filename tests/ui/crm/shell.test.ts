// 管理画面の枠: 未ログインの転送、枠のデータ（スタッフ、アカウント、選択、未対応の数、上限の帯）、
// /admin/login・/admin/logout・/admin/select-account、新着の確認 /admin/chats/updates。
import { describe, expect, it } from 'vite-plus/test';
import * as login from '../../../pages/admin/login.server';
import * as logout from '../../../pages/admin/logout.server';
import * as selectAccount from '../../../pages/admin/select-account.server';
import { isGuardedAdminPath, quotaNotice, readSelectedAccountId, safeAdminReturnTo } from '../../../src/server/admin-shell';
import { FAKE_ENV_KEY } from '../../helpers/env';
import { call, createFriend, createLineAccount, createStaff, setEnv } from '../../helpers';
import { logMessage } from '../../inbound/crm-fixtures';
import { callPage } from './harness';

describe('転送先と対象のパス', () => {
  it('/admin の下だけを通し、外への転送とログイン画面への転送を既定（友だち管理）に戻す', () => {
    expect(safeAdminReturnTo('/admin/friends?page=2')).toBe('/admin/friends?page=2');
    expect(safeAdminReturnTo('/admin')).toBe('/admin');
    for (const bad of ['https://evil.example/admin', '//evil.example/admin', '/\\evil', '/api/friends', '/admin/login', '/adminx', '', null, 'javascript:alert(1)']) {
      expect(safeAdminReturnTo(bad)).toBe('/admin/friends');
    }
  });

  it('ログイン、ログアウト、SSO、見本、新着の確認には枠を付けない', () => {
    expect(isGuardedAdminPath('/admin')).toBe(true);
    expect(isGuardedAdminPath('/admin/friends/x')).toBe(true);
    for (const p of ['/admin/login', '/admin/logout', '/admin/sso', '/admin/components', '/admin/chats/updates', '/api/friends', '/', '/administrator']) {
      expect(isGuardedAdminPath(p)).toBe(false);
    }
  });
});

describe('middleware 07（枠のデータ）', () => {
  it('未ログインの GET は元のパスを next に付けて /admin/login へ 302、POST は 303', async () => {
    const get = await callPage(null, { withShell: true, staff: 'none', path: '/admin/friends?page=2' });
    expect(get.status).toBe(302);
    expect(get.location).toBe('/admin/login?next=%2Fadmin%2Ffriends%3Fpage%3D2');
    const post = await callPage(null, { withShell: true, staff: 'none', method: 'POST', path: '/admin/tags' });
    expect(post.status).toBe(303);
    expect(post.location).toBe('/admin/login');
  });

  it('ログイン画面は未ログインでも転送しない', async () => {
    const res = await callPage(null, { withShell: true, staff: 'none', path: '/admin/login' });
    expect(res.status).toBe(200);
  });

  it('スタッフ、有効なアカウントだけ、cookie の選択、そのアカウントの未対応の数を入れる', async () => {
    const staff = await createStaff({ role: 'admin', name: '見本 担当' });
    const a1 = await createLineAccount({ name: '一号', displayOrder: 0 });
    const a2 = await createLineAccount({ name: '二号', displayOrder: 1 });
    await createLineAccount({ name: '停止中', displayOrder: 2, isActive: 0 });
    const f = await createFriend({ lineAccountId: a2.id });
    await logMessage({ friendId: f.id, content: '質問です' });

    const res = await callPage(null, { withShell: true, staff, accountId: a2.id, path: '/admin' });
    const shell = res.shared?.adminShell;
    expect(shell?.staff).toEqual({ name: '見本 担当', role: 'admin' });
    expect(shell?.accounts?.map((a) => a.name)).toEqual(['一号', '二号']);
    expect(shell?.selectedAccountId).toBe(a2.id);
    expect(shell?.unansweredCount).toBe(1);
    expect(shell?.endpoints).toEqual({ selectAccount: '/admin/select-account', logout: '/admin/logout' });

    // 保存した選択が無効なら先頭
    const fallback = await callPage(null, { withShell: true, staff, accountId: 'gone', path: '/admin' });
    expect(fallback.shared?.adminShell?.selectedAccountId).toBe(a1.id);
    expect(fallback.shared?.adminShell?.unansweredCount).toBe(0);
  });

  it('readSelectedAccountId は middleware が無くても cookie から同じ規則で決める', async () => {
    const a1 = await createLineAccount({ displayOrder: 0 });
    const a2 = await createLineAccount({ displayOrder: 1 });
    const read = (accountId?: string) =>
      callPage(async (c) => ({ id: await readSelectedAccountId(c) }), { accountId }).then((r) => r.props.id);
    expect(await read(a2.id)).toBe(a2.id);
    expect(await read()).toBe(a1.id);
  });

  it('上限の帯: 90% 以上で注意、超えたら誤り、上限なしなら出さない', async () => {
    const usage = (friends: [number, number], monthly: [number, number], exceeded = false) => ({
      friends: { used: friends[0], max: friends[1] },
      monthlyMessages: { used: monthly[0], max: monthly[1] },
      exceeded,
      noticeUrl: 'https://example.test/notice',
    });
    expect(quotaNotice(usage([10, 0], [10, 0]))).toBeNull();
    expect(quotaNotice(usage([10, 100], [10, 0]))).toBeNull();
    expect(quotaNotice(usage([95, 100], [10, 0]))).toMatchObject({ level: 'warning', message: '利用量：友だち 95/100', href: 'https://example.test/notice' });
    expect(quotaNotice(usage([101, 100], [1000, 1000], true))).toMatchObject({
      level: 'error',
      title: '設定された上限に達したため、一斉配信を一時停止しています',
      message: '利用量：友だち 101/100・今月の配信 1,000/1,000',
    });
  });

  it('環境変数の上限が近いと、枠のデータに帯が入る', async () => {
    setEnv({ QUOTA_FRIENDS_MAX: '1' });
    await createFriend();
    const res = await callPage(null, { withShell: true, path: '/admin' });
    expect(res.shared?.adminShell?.quota).toMatchObject({ level: 'warning' });
  });
});

describe('/admin/login', () => {
  it('キーが空か違えば欄の誤りにし、cookie を出さない', async () => {
    const empty = await callPage(login.action, { method: 'POST', staff: 'none', json: { apiKey: '  ' } });
    expect(empty.status).toBe(422);
    expect(empty.errors.apiKey).toBe('API キーを入力してください。');
    const wrong = await callPage(login.action, { method: 'POST', staff: 'none', json: { apiKey: 'nope' } });
    expect(wrong.status).toBe(422);
    expect(wrong.errors.apiKey).toMatch('API キーが正しくありません');
    expect(wrong.setCookies).toEqual([]);
  });

  it('正しいキーなら lh_admin_session と lh_csrf を出し、next へ 303。外の next は /admin', async () => {
    const staff = await createStaff({ role: 'staff' });
    const res = await callPage(login.action, { method: 'POST', staff: 'none', json: { apiKey: staff.apiKey, next: '/admin/chats?friend=x' } });
    expect(res.status).toBe(303);
    expect(res.location).toBe('/admin/chats?friend=x');
    expect(res.setCookies.some((c) => c.startsWith(`lh_admin_session=${encodeURIComponent(staff.apiKey!)}`) && c.includes('HttpOnly'))).toBe(true);
    expect(res.setCookies.some((c) => c.startsWith('lh_csrf=') && !c.includes('HttpOnly'))).toBe(true);

    const env = await callPage(login.action, { method: 'POST', staff: 'none', form: { apiKey: FAKE_ENV_KEY, next: 'https://evil.example' } });
    expect(env.status).toBe(303);
    expect(env.location).toBe('/admin/friends');
  });

  it('ログイン中に開くと next へ転送する', async () => {
    const res = await callPage(login.loader, { path: '/admin/login?next=%2Fadmin%2Ftags' });
    expect(res.status).toBe(302);
    expect(res.location).toBe('/admin/tags');
    const anon = await callPage(login.loader, { staff: 'none', path: '/admin/login?next=%2Fadmin%2Ftags' });
    expect(anon.props).toEqual({ next: '/admin/tags' });
  });
});

describe('/admin/logout', () => {
  it('両方の cookie を消して /admin/login へ 303', async () => {
    const res = await callPage(logout.action, { method: 'POST' });
    expect(res.status).toBe(303);
    expect(res.location).toBe('/admin/login');
    expect(res.setCookies.filter((c) => c.includes('Max-Age=0')).map((c) => c.split('=')[0])).toEqual(['lh_admin_session', 'lh_csrf']);
  });
});

describe('/admin/select-account', () => {
  it('有効なアカウントを cookie に入れて returnTo へ 303', async () => {
    const a = await createLineAccount();
    const res = await callPage(selectAccount.action, { method: 'POST', form: { accountId: a.id, returnTo: '/admin/friends' } });
    expect(res.status).toBe(303);
    expect(res.location).toBe('/admin/friends');
    expect(res.setCookies[0]).toContain(`lc_account=${a.id}`);
    expect(res.setCookies[0]).toContain('HttpOnly');
  });

  it('無いか停止中なら 400、外の returnTo は /admin、未ログインはログインへ', async () => {
    const stopped = await createLineAccount({ isActive: 0 });
    for (const accountId of [stopped.id, 'missing']) {
      const res = await callPage(selectAccount.action, { method: 'POST', form: { accountId, returnTo: '/admin' } });
      expect(res.status).toBe(400);
      expect(res.setCookies).toEqual([]);
    }
    const a = await createLineAccount();
    const ext = await callPage(selectAccount.action, { method: 'POST', form: { accountId: a.id, returnTo: '//evil.example' } });
    expect(ext.location).toBe('/admin/friends');
    const anon = await callPage(selectAccount.action, { method: 'POST', staff: 'none', form: { accountId: a.id } });
    expect(anon.status).toBe(303);
    expect(anon.location).toBe('/admin/login');
  });
});

describe('GET /admin/chats/updates', () => {
  it('未ログインは 401。新しいメッセージで版が変わる', async () => {
    expect((await call('GET', '/admin/chats/updates')).status).toBe(401);
    const staff = await createStaff();
    const a = await createLineAccount();
    const f = await createFriend({ lineAccountId: a.id });
    const cookies = { lh_admin_session: staff.apiKey!, lc_account: a.id };
    const first = (await call('GET', `/admin/chats/updates?friend=${f.id}`, { cookies })).json().data;
    await logMessage({ friendId: f.id, content: '新着', createdAt: '2026-11-26T10:00:00.000+09:00' });
    const res = await call('GET', `/admin/chats/updates?friend=${f.id}`, { cookies });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const second = res.json().data;
    expect(second.list).not.toBe(first.list);
    expect(second.thread).not.toBe(first.thread);
  });

  it('ほかのアカウントの友だちの版は返さない', async () => {
    const staff = await createStaff();
    const a = await createLineAccount();
    const b = await createLineAccount();
    const other = await createFriend({ lineAccountId: b.id });
    const res = await call('GET', `/admin/chats/updates?friend=${other.id}`, { cookies: { lh_admin_session: staff.apiKey!, lc_account: a.id } });
    expect(res.json().data.thread).toBeNull();
  });
});
