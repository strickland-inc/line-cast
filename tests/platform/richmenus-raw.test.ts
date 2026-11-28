import { describe, expect, it } from 'vite-plus/test';
import { FAKE_ENV_KEY } from '../helpers/env';
import { call, cookieSession, createFriend, createLineAccount, createStaff, lineApi } from '../helpers';

const OWNER = FAKE_ENV_KEY;
const UNAUTHORIZED = { success: false, error: 'Unauthorized' };

describe('GET /api/rich-menus', () => {
  it('accountId のアカウントのトークンで LINE の一覧をそのまま返す', async () => {
    const account = await createLineAccount();
    lineApi.on('GET', '/v2/bot/richmenu/list', { json: { richmenus: [{ richMenuId: 'richmenu-1', name: 'A' }] } });
    const res = await call('GET', `/api/rich-menus?accountId=${account.id}`, { bearer: OWNER });
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({ success: true, data: [{ richMenuId: 'richmenu-1', name: 'A' }] });
    expect(lineApi.last()!.headers.authorization).toBe(`Bearer ${account.channelAccessToken}`);
  });

  it('accountId が無いか見つからなければ既定（有効なアカウントが2つ以上なら env のトークン）', async () => {
    await createLineAccount();
    await createLineAccount();
    await call('GET', '/api/rich-menus?accountId=nope', { bearer: OWNER });
    expect(lineApi.last()!.headers.authorization).toBe('Bearer test-env-channel-token');
  });

  it('LINE の失敗は 500 で文を添える。未認証は 401', async () => {
    lineApi.on('GET', '/v2/bot/richmenu/list', { status: 401, text: 'bad token' });
    const res = await call('GET', '/api/rich-menus', { bearer: OWNER });
    expect(res.status).toBe(500);
    expect(res.json().error).toBe('Failed to fetch rich menus: LINE API error: 401  — bad token');
    expect((await call('GET', '/api/rich-menus')).json()).toEqual(UNAUTHORIZED);
  });
});

describe('POST /api/rich-menus', () => {
  it('本文をそのまま LINE に渡し 201 で richMenuId を返す', async () => {
    lineApi.on('POST', '/v2/bot/richmenu', { json: { richMenuId: 'richmenu-9' } });
    const menu = { size: { width: 2500, height: 843 }, selected: false, name: 'n', chatBarText: 'c', areas: [] };
    const staff = await createStaff();
    const res = await call('POST', '/api/rich-menus', { ...cookieSession(staff.apiKey), json: menu });
    expect(res.status).toBe(201);
    expect(res.json()).toEqual({ success: true, data: { richMenuId: 'richmenu-9' } });
    expect(lineApi.last()!.json()).toEqual(menu);
  });

  it('JSON でない本文は 500。未認証は 401', async () => {
    const res = await call('POST', '/api/rich-menus', { bearer: OWNER, body: 'x', headers: { 'content-type': 'application/json' } });
    expect(res.status).toBe(500);
    expect(res.json().error).toMatch(/^Failed to create rich menu: /);
    expect((await call('POST', '/api/rich-menus', { json: {} })).status).toBe(401);
  });
});

describe('DELETE /api/rich-menus/:id と POST /api/rich-menus/:id/default', () => {
  it('LINE のメニューを消す・全員の既定にする（ID はエンコードして送る）', async () => {
    expect((await call('DELETE', '/api/rich-menus/richmenu-1', { bearer: OWNER })).json()).toEqual({ success: true, data: null });
    expect(lineApi.last()).toMatchObject({ method: 'DELETE', pathname: '/v2/bot/richmenu/richmenu-1' });
    expect((await call('POST', '/api/rich-menus/richmenu-1/default', { bearer: OWNER })).json()).toEqual({ success: true, data: null });
    expect(lineApi.last()).toMatchObject({ method: 'POST', pathname: '/v2/bot/user/all/richmenu/richmenu-1' });
  });

  it('LINE の失敗は 500、未認証は 401', async () => {
    lineApi.on('DELETE', '/v2/bot/richmenu/richmenu-1', { status: 404, text: 'nf' });
    const res = await call('DELETE', '/api/rich-menus/richmenu-1', { bearer: OWNER });
    expect(res.status).toBe(500);
    expect(res.json().error).toMatch(/^Failed to delete rich menu: LINE API error: 404/);
    expect((await call('DELETE', '/api/rich-menus/richmenu-1')).status).toBe(401);
    expect((await call('POST', '/api/rich-menus/richmenu-1/default')).status).toBe(401);
  });
});

describe('POST /api/rich-menus/:id/image', () => {
  it('JSON の imageData（data URI の前置きつき）を JPEG として上げる', async () => {
    const res = await call('POST', '/api/rich-menus/richmenu-1/image', {
      bearer: OWNER,
      json: { imageData: `data:image/jpeg;base64,${btoa('JPEG')}`, contentType: 'image/jpeg' },
    });
    expect(res.json()).toEqual({ success: true, data: null });
    const sent = lineApi.last()!;
    expect(sent).toMatchObject({ host: 'api-data.line.me', pathname: '/v2/bot/richmenu/richmenu-1/content', bodyText: 'JPEG' });
    expect(sent.headers['content-type']).toBe('image/jpeg');
  });

  it('旧来の image の欄と、そのままの画像の本文も受ける', async () => {
    await call('POST', '/api/rich-menus/richmenu-1/image', { bearer: OWNER, json: { image: btoa('PNG') } });
    expect(lineApi.last()!.headers['content-type']).toBe('image/png');
    await call('POST', '/api/rich-menus/richmenu-1/image', { bearer: OWNER, body: 'RAW', headers: { 'content-type': 'image/jpg' } });
    expect(lineApi.last()).toMatchObject({ bodyText: 'RAW' });
    expect(lineApi.last()!.headers['content-type']).toBe('image/jpeg');
  });

  it('base64 が無い、Content-Type が違うと 400。未認証は 401', async () => {
    const none = await call('POST', '/api/rich-menus/richmenu-1/image', { bearer: OWNER, json: {} });
    expect(none.status).toBe(400);
    expect(none.json().error).toBe('image (base64) is required');
    const wrong = await call('POST', '/api/rich-menus/richmenu-1/image', { bearer: OWNER, body: 'x', headers: { 'content-type': 'text/plain' } });
    expect(wrong.status).toBe(400);
    expect(wrong.json().error).toBe('Content-Type must be application/json (with base64) or image/png or image/jpeg');
    expect(lineApi.requests).toHaveLength(0);
    expect((await call('POST', '/api/rich-menus/richmenu-1/image', { json: {} })).status).toBe(401);
  });
});

describe('/api/friends/:friendId/rich-menu', () => {
  it('POST は友だちのアカウントのトークンで割り当てる', async () => {
    const account = await createLineAccount();
    const friend = await createFriend({ lineAccountId: account.id });
    const res = await call('POST', `/api/friends/${friend.id}/rich-menu`, { bearer: OWNER, json: { richMenuId: 'richmenu-1' } });
    expect(res.json()).toEqual({ success: true, data: null });
    expect(lineApi.last()).toMatchObject({ method: 'POST', pathname: `/v2/bot/user/${friend.lineUserId}/richmenu/richmenu-1` });
    expect(lineApi.last()!.headers.authorization).toBe(`Bearer ${account.channelAccessToken}`);
  });

  it('POST の richMenuId なしは 400、友だちなしは 404、未認証は 401', async () => {
    const friend = await createFriend();
    const res = await call('POST', `/api/friends/${friend.id}/rich-menu`, { bearer: OWNER, json: {} });
    expect(res.status).toBe(400);
    expect(res.json().error).toBe('richMenuId is required');
    const missing = await call('POST', '/api/friends/nope/rich-menu', { bearer: OWNER, json: { richMenuId: 'r' } });
    expect(missing.status).toBe(404);
    expect(missing.json()).toEqual({ success: false, error: 'Friend not found' });
    expect((await call('POST', `/api/friends/${friend.id}/rich-menu`, { json: { richMenuId: 'r' } })).status).toBe(401);
  });

  it('DELETE は個別のメニューを外す。友だちなしは 404、未認証は 401', async () => {
    const friend = await createFriend();
    expect((await call('DELETE', `/api/friends/${friend.id}/rich-menu`, { bearer: OWNER })).json()).toEqual({ success: true, data: null });
    expect(lineApi.last()).toMatchObject({ method: 'DELETE', pathname: `/v2/bot/user/${friend.lineUserId}/richmenu` });
    expect((await call('DELETE', '/api/friends/nope/rich-menu', { bearer: OWNER })).status).toBe(404);
    expect((await call('DELETE', `/api/friends/${friend.id}/rich-menu`)).status).toBe(401);
  });

  it('GET は個別のメニューと名前を返す', async () => {
    const friend = await createFriend();
    lineApi.on('GET', `/v2/bot/user/${friend.lineUserId}/richmenu`, { json: { richMenuId: 'richmenu-own' } });
    lineApi.on('GET', '/v2/bot/richmenu/list', { json: { richmenus: [{ richMenuId: 'richmenu-own', name: '個別' }] } });
    const res = await call('GET', `/api/friends/${friend.id}/rich-menu`, { bearer: OWNER });
    expect(res.json()).toEqual({ success: true, data: { id: 'richmenu-own', name: '個別', isDefault: false } });
  });

  it('GET は個別が無ければ全体の既定、両方無ければ id が null', async () => {
    const friend = await createFriend();
    lineApi.on('GET', `/v2/bot/user/${friend.lineUserId}/richmenu`, { status: 404, json: {} });
    lineApi.once('GET', '/v2/bot/user/all/richmenu', { json: { richMenuId: 'richmenu-def' } });
    lineApi.on('GET', '/v2/bot/richmenu/list', { status: 500, text: '' });
    const res = await call('GET', `/api/friends/${friend.id}/rich-menu`, { bearer: OWNER });
    expect(res.json().data).toEqual({ id: 'richmenu-def', name: null, isDefault: true });
    lineApi.on('GET', '/v2/bot/user/all/richmenu', { status: 404, json: {} });
    const none = await call('GET', `/api/friends/${friend.id}/rich-menu`, { bearer: OWNER });
    expect(none.json().data).toEqual({ id: null, name: null, isDefault: false });
  });

  it('GET の個別の取得が 404 以外で失敗したら 500（既定を誤って見せない）。友だちなしは 404、未認証は 401', async () => {
    const friend = await createFriend();
    lineApi.on('GET', `/v2/bot/user/${friend.lineUserId}/richmenu`, { status: 401, text: 'expired' });
    const res = await call('GET', `/api/friends/${friend.id}/rich-menu`, { bearer: OWNER });
    expect(res.status).toBe(500);
    expect(res.json().error).toMatch(/^Failed to fetch friend rich menu: LINE API error: 401/);
    expect((await call('GET', '/api/friends/nope/rich-menu', { bearer: OWNER })).status).toBe(404);
    expect((await call('GET', `/api/friends/${friend.id}/rich-menu`)).status).toBe(401);
  });
});
