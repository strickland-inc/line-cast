import { friendTags, richMenuGroups, richMenuPages, tags } from '@schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import { toJstString } from '../../src/server/time';
import { FAKE_ENV_KEY } from '../helpers/env';
import {
  call,
  cookieSession,
  createFriend,
  createLineAccount,
  createStaff,
  lineApi,
  testDb,
  testImages,
} from '../helpers';

const OWNER = FAKE_ENV_KEY;
const UNAUTHORIZED = { success: false, error: 'Unauthorized' };

/** IHDR の幅と高さだけを持つ PNG の先頭（検査はヘッダしか読まない） */
function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

const area = (actionType = 'uri', actionData: Record<string, unknown> = { uri: 'https://example.test/' }) => ({
  boundsX: 0,
  boundsY: 0,
  boundsWidth: 1250,
  boundsHeight: 843,
  actionType,
  actionData,
});

function groupBody(accountId: string, overrides: Record<string, unknown> = {}) {
  return {
    accountId,
    name: 'メインメニュー',
    chatBarText: 'メニュー',
    size: 'large',
    pages: [
      { name: 'ページ 1', orderIndex: 0, areas: [area()] },
      { name: 'ページ 2', orderIndex: 1, areas: [area('message', { text: 'こんにちは' })] },
    ],
    ...overrides,
  };
}

async function createGroupViaApi(accountId: string, overrides: Record<string, unknown> = {}) {
  const res = await call('POST', '/api/rich-menu-groups', { bearer: OWNER, json: groupBody(accountId, overrides) });
  expect(res.status).toBe(200);
  return res.json().data as { id: string; pages: Array<{ id: string; orderIndex: number }> };
}

/** 画像を付けた公開前のグループ */
async function groupWithImages(accountId: string) {
  const group = await createGroupViaApi(accountId);
  for (const page of group.pages) {
    const res = await call('POST', `/api/rich-menu-groups/${group.id}/pages/${page.id}/image`, {
      bearer: OWNER,
      body: png(2500, 1686) as BodyInit,
      headers: { 'content-type': 'image/png' },
    });
    expect(res.status).toBe(200);
  }
  return group;
}

async function groupRow(id: string) {
  const [row] = await testDb().select().from(richMenuGroups).where(eq(richMenuGroups.id, id));
  return row!;
}

async function pageRows(groupId: string) {
  return testDb().select().from(richMenuPages).where(eq(richMenuPages.groupId, groupId)).orderBy(richMenuPages.orderIndex);
}

function mockRichMenuCreation() {
  let n = 0;
  lineApi.on('POST', '/v2/bot/richmenu', () => ({ json: { richMenuId: `richmenu-new${++n}` } }));
  lineApi.on('GET', '/v2/bot/user/all/richmenu', { status: 404, json: { message: 'no default' } });
}

describe('GET /api/rich-menu-groups', () => {
  it('アカウントのグループを、既定ページの画像をサムネにして返す', async () => {
    const account = await createLineAccount();
    const group = await groupWithImages(account.id);
    const res = await call('GET', `/api/rich-menu-groups?accountId=${account.id}`, { bearer: OWNER });
    expect(res.status).toBe(200);
    const [item] = res.json().data;
    expect(item).toMatchObject({ id: group.id, accountId: account.id, status: 'draft', isDefaultForAll: false, selected: false });
    expect(item.thumbnailR2Key).toMatch(new RegExp(`^rich-menus/${account.id}/${group.id}/${group.pages[0]!.id}/\\d+\\.png$`));
  });

  it('accountId が無ければ 400', async () => {
    const res = await call('GET', '/api/rich-menu-groups', { bearer: OWNER });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ success: false, error: 'accountId query param required' });
  });

  it('未認証は 401', async () => {
    const res = await call('GET', '/api/rich-menu-groups?accountId=a');
    expect(res.status).toBe(401);
    expect(res.json()).toEqual(UNAUTHORIZED);
  });
});

describe('POST /api/rich-menu-groups', () => {
  it('下書きで作り、詳細の形を 200 で返す（領域は入れた順）', async () => {
    const account = await createLineAccount();
    const staff = await createStaff();
    const res = await call('POST', '/api/rich-menu-groups', {
      ...cookieSession(staff.apiKey),
      json: groupBody(account.id, {
        selected: true,
        pages: [{ id: 'ignored', name: 'P', orderIndex: 0, areas: [area('postback', { data: 'a=1' }), area()] }],
      }),
    });
    expect(res.status).toBe(200);
    const data = res.json().data;
    expect(data).toMatchObject({ accountId: account.id, status: 'draft', selected: true, publishingAt: null });
    expect(data.pages[0].id).not.toBe('ignored');
    expect(data.defaultPageId).toBe(data.pages[0].id);
    expect(data.pages[0].aliasId).toBe(`lhx-${data.id.slice(0, 8)}-0`);
    expect(data.pages[0].areas.map((a: { actionType: string }) => a.actionType)).toEqual(['postback', 'uri']);
    expect(data.pages[0].areas[0].actionData).toEqual({ data: 'a=1' });
  });

  it.each([
    ['size が不正', { size: 'huge' }, 'size must be large or compact'],
    ['accountId が無い', { accountId: '' }, 'accountId required'],
    ['chatBarText が 15 字', { chatBarText: 'あ'.repeat(15) }, 'chatBarText required (1..14 chars)'],
    ['orderIndex が飛ぶ', { pages: [{ name: 'a', orderIndex: 1, areas: [] }] }, 'page.orderIndex must be 0..N-1 with no duplicates'],
    ['領域が 21 個', { pages: [{ name: 'a', orderIndex: 0, areas: Array.from({ length: 21 }, () => area()) }] }, 'page.areas exceeds LINE limit of 20'],
    [
      '同じ page.id が2回',
      { pages: [{ id: 'x', name: 'a', orderIndex: 0, areas: [] }, { id: 'x', name: 'b', orderIndex: 1, areas: [] }] },
      'page.id "x" is duplicated in pages array',
    ],
    [
      'タブ切替を含む',
      { pages: [{ name: 'a', orderIndex: 0, areas: [area('richmenuswitch', { targetPageId: 'p' })] }] },
      'create payload may not include richmenuswitch actions; create the group first, then PATCH with switcher actions',
    ],
  ])('%s は 400', async (_label, overrides, error) => {
    const account = await createLineAccount();
    const res = await call('POST', '/api/rich-menu-groups', { bearer: OWNER, json: groupBody(account.id, overrides) });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ success: false, error });
  });

  it('JSON でない本文は 400 invalid JSON body', async () => {
    const res = await call('POST', '/api/rich-menu-groups', { bearer: OWNER, body: '{', headers: { 'content-type': 'application/json' } });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ success: false, error: 'invalid JSON body' });
  });

  it('未認証は 401', async () => {
    const res = await call('POST', '/api/rich-menu-groups', { json: {} });
    expect(res.status).toBe(401);
  });
});

describe('GET・PATCH・DELETE /api/rich-menu-groups/:groupId', () => {
  it('GET は詳細、無ければ 404 not found、未認証は 401', async () => {
    const account = await createLineAccount();
    const group = await createGroupViaApi(account.id);
    const res = await call('GET', `/api/rich-menu-groups/${group.id}`, { bearer: OWNER });
    expect(res.json().data.pages).toHaveLength(2);
    const missing = await call('GET', '/api/rich-menu-groups/nope', { bearer: OWNER });
    expect(missing.status).toBe(404);
    expect(missing.json()).toEqual({ success: false, error: 'not found' });
    expect((await call('GET', `/api/rich-menu-groups/${group.id}`)).status).toBe(401);
  });

  it('PATCH はメタを変え、pages の id が一致したページの画像を残してページを置き換える', async () => {
    const account = await createLineAccount();
    const group = await groupWithImages(account.id);
    const [first] = await pageRows(group.id);
    const res = await call('PATCH', `/api/rich-menu-groups/${group.id}`, {
      bearer: OWNER,
      json: {
        name: '新しい名前',
        isDefaultForAll: true,
        pages: [
          { id: first!.id, name: '残す', orderIndex: 1, areas: [area('richmenuswitch', { targetPageId: 'x' })] },
          { name: '新規', orderIndex: 0, areas: [] },
        ],
      },
    });
    expect(res.status).toBe(200);
    const data = res.json().data;
    expect(data).toMatchObject({ name: '新しい名前', isDefaultForAll: true });
    const kept = data.pages.find((p: { id: string }) => p.id === first!.id);
    expect(kept).toMatchObject({ name: '残す', orderIndex: 1, imageR2Key: first!.imageR2Key, aliasId: `lhx-${group.id.slice(0, 8)}-1` });
    const fresh = data.pages.find((p: { orderIndex: number }) => p.orderIndex === 0);
    expect(fresh.imageR2Key).toBeNull();
    expect(data.defaultPageId).toBe(fresh.id);
  });

  it('PATCH の誤りは 400、無いグループは 404', async () => {
    const account = await createLineAccount();
    const group = await createGroupViaApi(account.id);
    const res = await call('PATCH', `/api/rich-menu-groups/${group.id}`, { bearer: OWNER, json: { selected: 'yes' } });
    expect(res.status).toBe(400);
    expect(res.json().error).toBe('selected must be boolean');
    expect((await call('PATCH', '/api/rich-menu-groups/nope', { bearer: OWNER, json: {} })).status).toBe(404);
    expect((await call('PATCH', `/api/rich-menu-groups/${group.id}`, { json: {} })).status).toBe(401);
  });

  it('DELETE は下書きを消す。公開中は force が無ければ 409、force で消す', async () => {
    const account = await createLineAccount();
    const draft = await createGroupViaApi(account.id);
    const res = await call('DELETE', `/api/rich-menu-groups/${draft.id}`, { bearer: OWNER });
    expect(res.json()).toEqual({ success: true });
    expect(await pageRows(draft.id)).toEqual([]);

    const published = await createGroupViaApi(account.id);
    await testDb().update(richMenuGroups).set({ status: 'published' }).where(eq(richMenuGroups.id, published.id));
    const refused = await call('DELETE', `/api/rich-menu-groups/${published.id}`, { bearer: OWNER });
    expect(refused.status).toBe(409);
    expect(refused.json().error).toContain('group is published');
    const forced = await call('DELETE', `/api/rich-menu-groups/${published.id}?force=true`, { bearer: OWNER });
    expect(forced.status).toBe(200);
    expect((await call('DELETE', `/api/rich-menu-groups/${published.id}`, { bearer: OWNER })).status).toBe(404);
    expect((await call('DELETE', `/api/rich-menu-groups/${published.id}`)).status).toBe(401);
  });
});

describe('POST /api/rich-menu-groups/:groupId/pages/:pageId/image', () => {
  const upload = (groupId: string, pageId: string, body: Uint8Array, type = 'image/png', bearer: string | undefined = OWNER) =>
    call('POST', `/api/rich-menu-groups/${groupId}/pages/${pageId}/image`, {
      bearer,
      body: body as BodyInit,
      headers: { 'content-type': type },
    });

  it('R2 に置き、ページの画像キーを書く', async () => {
    const account = await createLineAccount();
    const group = await createGroupViaApi(account.id);
    const res = await upload(group.id, group.pages[0]!.id, png(2500, 1686));
    expect(res.status).toBe(200);
    const data = res.json().data;
    expect(data).toMatchObject({ imageContentType: 'image/png', size: 'large' });
    expect(testImages().objects.get(data.imageR2Key)?.httpMetadata.contentType).toBe('image/png');
    expect((await pageRows(group.id))[0]!.imageR2Key).toBe(data.imageR2Key);
  });

  it('型の誤り、寸法の誤り、グループとの size の食い違いは 400。別グループのページは 404。未認証は 401', async () => {
    const account = await createLineAccount();
    const group = await createGroupViaApi(account.id);
    const pageId = group.pages[0]!.id;
    expect((await upload(group.id, pageId, png(2500, 1686), 'image/png; charset=binary')).json().error).toBe(
      'content-type must be image/png or image/jpeg',
    );
    expect((await upload(group.id, pageId, png(100, 100))).json().error).toBe(
      'dimensions 100x100 are not supported (need 2500x1686 or 2500x843)',
    );
    expect((await upload(group.id, pageId, png(2500, 843))).json().error).toBe(
      "image size 'compact' does not match group size 'large'",
    );
    const other = await upload(group.id, 'other-page', png(2500, 1686));
    expect(other.status).toBe(404);
    expect(other.json().error).toBe('page not found in group');
    expect((await upload(group.id, pageId, png(2500, 1686), 'image/png', '')).status).toBe(401);
  });
});

describe('GET /api/rich-menu-images/:key', () => {
  it('rich-menus/ の下だけを認証なしで返す', async () => {
    await testImages().put('rich-menus/a/b/c/1.png', 'img', { httpMetadata: { contentType: 'image/png' } });
    await testImages().put('archive/secret.json', 'x');
    const res = await call('GET', '/api/rich-menu-images/rich-menus/a/b/c/1.png');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('private, max-age=60');
    expect(res.text).toBe('img');
    expect((await call('GET', '/api/rich-menu-images/archive/secret.json')).status).toBe(404);
    expect((await call('GET', '/api/rich-menu-images/rich-menus/missing.png')).status).toBe(404);
  });
});

describe('POST /api/rich-menu-groups/:groupId/publish', () => {
  it('ページごとに作って画像を上げ、alias を張り替え、古いメニューを消し、公開済みにする', async () => {
    const account = await createLineAccount();
    const group = await groupWithImages(account.id);
    const [first] = await pageRows(group.id);
    await testDb().update(richMenuPages).set({ lineRichmenuId: 'richmenu-old0' }).where(eq(richMenuPages.id, first!.id));
    mockRichMenuCreation();

    const res = await call('POST', `/api/rich-menu-groups/${group.id}/publish`, { bearer: OWNER });
    expect(res.status).toBe(200);
    expect(res.json().data).toEqual({
      pages: [
        { pageId: group.pages[0]!.id, newRichMenuId: 'richmenu-new1' },
        { pageId: group.pages[1]!.id, newRichMenuId: 'richmenu-new2' },
      ],
    });
    const created = lineApi.calls('POST', '/v2/bot/richmenu');
    expect(created[0]!.headers.authorization).toBe(`Bearer ${account.channelAccessToken}`);
    expect(created[0]!.json()).toMatchObject({ size: { width: 2500, height: 1686 }, chatBarText: 'メニュー', selected: false });
    expect(lineApi.calls('POST', /\/v2\/bot\/richmenu\/richmenu-new1\/content$/)[0]!.host).toBe('api-data.line.me');
    expect(lineApi.calls('POST', '/v2/bot/richmenu/alias').map((r) => r.json())).toEqual([
      { richMenuAliasId: `lhx-${group.id.slice(0, 8)}-0`, richMenuId: 'richmenu-new1' },
      { richMenuAliasId: `lhx-${group.id.slice(0, 8)}-1`, richMenuId: 'richmenu-new2' },
    ]);
    expect(lineApi.calls('DELETE', '/v2/bot/richmenu/richmenu-old0')).toHaveLength(1);
    expect((await pageRows(group.id)).map((p) => p.lineRichmenuId)).toEqual(['richmenu-new1', 'richmenu-new2']);
    expect(await groupRow(group.id)).toMatchObject({ status: 'published', publishingAt: null });
  });

  it('タブ切替の行き先を alias に置き換えて送る', async () => {
    const account = await createLineAccount();
    const group = await groupWithImages(account.id);
    const target = group.pages[1]!.id;
    const patched = await call('PATCH', `/api/rich-menu-groups/${group.id}`, {
      bearer: OWNER,
      json: {
        pages: [
          { id: group.pages[0]!.id, name: 'A', orderIndex: 0, areas: [area('richmenuswitch', { targetPageId: target })] },
          { id: target, name: 'B', orderIndex: 1, areas: [] },
        ],
      },
    });
    expect(patched.status).toBe(200);
    mockRichMenuCreation();
    expect((await call('POST', `/api/rich-menu-groups/${group.id}/publish`, { bearer: OWNER })).status).toBe(200);
    expect(lineApi.calls('POST', '/v2/bot/richmenu')[0]!.json().areas[0].action).toEqual({
      type: 'richmenuswitch',
      richMenuAliasId: `lhx-${group.id.slice(0, 8)}-1`,
      data: `switch-to-${target}`,
    });
  });

  it('isDefaultForAll なら先頭ページを全員の既定にする', async () => {
    const account = await createLineAccount();
    const group = await groupWithImages(account.id);
    await testDb().update(richMenuGroups).set({ isDefaultForAll: 1 }).where(eq(richMenuGroups.id, group.id));
    mockRichMenuCreation();
    await call('POST', `/api/rich-menu-groups/${group.id}/publish`, { bearer: OWNER });
    expect(lineApi.calls('POST', '/v2/bot/user/all/richmenu/richmenu-new1')).toHaveLength(1);
  });

  it('期限内のロックは 409 already publishing。10 分より古いロックは取り直して公開する', async () => {
    const account = await createLineAccount();
    const group = await groupWithImages(account.id);
    await testDb().update(richMenuGroups).set({ publishingAt: toJstString(new Date()) }).where(eq(richMenuGroups.id, group.id));
    const busy = await call('POST', `/api/rich-menu-groups/${group.id}/publish`, { bearer: OWNER });
    expect(busy.status).toBe(409);
    expect(busy.json()).toEqual({ success: false, error: 'already publishing' });

    const stale = toJstString(new Date(Date.now() - 11 * 60_000));
    await testDb().update(richMenuGroups).set({ publishingAt: stale }).where(eq(richMenuGroups.id, group.id));
    mockRichMenuCreation();
    const res = await call('POST', `/api/rich-menu-groups/${group.id}/publish`, { bearer: OWNER });
    expect(res.status).toBe(200);
    expect(await groupRow(group.id)).toMatchObject({ status: 'published', publishingAt: null });
  });

  it('途中で LINE が失敗したら 500 でロックを外す。済んだページの ID は D1 に残る', async () => {
    const account = await createLineAccount();
    const group = await groupWithImages(account.id);
    let n = 0;
    lineApi.on('POST', '/v2/bot/richmenu', () =>
      ++n === 1 ? { json: { richMenuId: 'richmenu-new1' } } : { status: 400, json: { message: 'bad' } },
    );
    const res = await call('POST', `/api/rich-menu-groups/${group.id}/publish`, { bearer: OWNER });
    expect(res.status).toBe(500);
    expect(res.json().error).toBe('LINE createRichMenu failed: 400 {"message":"bad"}');
    expect((await pageRows(group.id)).map((p) => p.lineRichmenuId)).toEqual(['richmenu-new1', null]);
    expect(await groupRow(group.id)).toMatchObject({ status: 'draft', publishingAt: null });
  });

  it('画像の無いページがあれば 500、無いグループは 404、未認証は 401', async () => {
    const account = await createLineAccount();
    const group = await createGroupViaApi(account.id);
    const res = await call('POST', `/api/rich-menu-groups/${group.id}/publish`, { bearer: OWNER });
    expect(res.status).toBe(500);
    expect(res.json().error).toContain('has no image');
    expect((await call('POST', '/api/rich-menu-groups/nope/publish', { bearer: OWNER })).status).toBe(404);
    expect((await call('POST', `/api/rich-menu-groups/${group.id}/publish`)).status).toBe(401);
  });
});

describe('POST /api/rich-menu-groups/:groupId/unpublish', () => {
  it('alias とメニューを消し、自分が既定なら外して下書きに戻す。LINE の失敗は warnings に積む', async () => {
    const account = await createLineAccount();
    const group = await createGroupViaApi(account.id);
    const [p0, p1] = await pageRows(group.id);
    await testDb().update(richMenuPages).set({ lineRichmenuId: 'richmenu-a' }).where(eq(richMenuPages.id, p0!.id));
    await testDb().update(richMenuPages).set({ lineRichmenuId: 'richmenu-b' }).where(eq(richMenuPages.id, p1!.id));
    await testDb().update(richMenuGroups).set({ status: 'published', isDefaultForAll: 1 }).where(eq(richMenuGroups.id, group.id));
    lineApi.on('DELETE', '/v2/bot/richmenu/richmenu-b', { status: 500, json: { message: 'down' } });
    lineApi.on('GET', '/v2/bot/user/all/richmenu', { json: { richMenuId: 'richmenu-a' } });

    const res = await call('POST', `/api/rich-menu-groups/${group.id}/unpublish`, { bearer: OWNER });
    expect(res.status).toBe(200);
    const data = res.json().data;
    expect(data.pages).toEqual([
      { pageId: p0!.id, clearedRichMenuId: 'richmenu-a' },
      { pageId: p1!.id, clearedRichMenuId: 'richmenu-b' },
    ]);
    expect(data.warnings).toEqual(['delete richmenu richmenu-b failed: LINE deleteRichMenu failed: 500 {"message":"down"}']);
    expect(lineApi.calls('DELETE', '/v2/bot/user/all/richmenu')).toHaveLength(1);
    expect(await groupRow(group.id)).toMatchObject({ status: 'draft', isDefaultForAll: 0 });
    expect((await pageRows(group.id)).map((p) => p.lineRichmenuId)).toEqual([null, null]);
  });

  it('無いグループは 404、未認証は 401', async () => {
    expect((await call('POST', '/api/rich-menu-groups/nope/unpublish', { bearer: OWNER })).status).toBe(404);
    expect((await call('POST', '/api/rich-menu-groups/nope/unpublish')).status).toBe(401);
  });
});

describe('POST /api/rich-menu-groups/:groupId/apply-to-tag', () => {
  async function publishedGroup(accountId: string) {
    const group = await createGroupViaApi(accountId);
    await testDb().update(richMenuGroups).set({ status: 'published' }).where(eq(richMenuGroups.id, group.id));
    await testDb().update(richMenuPages).set({ lineRichmenuId: 'richmenu-live' }).where(eq(richMenuPages.id, group.pages[0]!.id));
    return group;
  }

  it('bulk-link: タグの付いたフォロー中の友だちへ 500 人ずつ割り当てる', async () => {
    const account = await createLineAccount();
    const group = await publishedGroup(account.id);
    const [tag] = await testDb().insert(tags).values({ id: 'tag-1', name: 'VIP' }).returning();
    const members = [];
    for (let i = 0; i < 501; i++) members.push(await createFriend({ lineAccountId: account.id }));
    // D1 の bind の上限に当たらないよう 8 行ずつ入れる
    for (let i = 0; i < members.length; i += 8) {
      await testDb().insert(friendTags).values(members.slice(i, i + 8).map((f) => ({ friendId: f.id, tagId: tag!.id })));
    }
    // 対象外: タグなし、ブロック中、別アカウント
    await createFriend({ lineAccountId: account.id });
    const blocked = await createFriend({ lineAccountId: account.id, isFollowing: 0 });
    await testDb().insert(friendTags).values({ friendId: blocked.id, tagId: tag!.id });

    const res = await call('POST', `/api/rich-menu-groups/${group.id}/apply-to-tag`, { bearer: OWNER, json: { tagId: tag!.id } });
    expect(res.status).toBe(200);
    expect(res.json().data).toEqual({ chunks: 2, total: 501 });
    const calls = lineApi.calls('POST', '/v2/bot/richmenu/bulk/link');
    expect(calls.map((c) => c.json().userIds.length)).toEqual([500, 1]);
    expect(calls[0]!.json().richMenuId).toBe('richmenu-live');
  });

  it('bulk-link で対象が 0 人なら送らない。tagId が null ならアカウントの全フォロワー', async () => {
    const account = await createLineAccount();
    const group = await publishedGroup(account.id);
    const none = await call('POST', `/api/rich-menu-groups/${group.id}/apply-to-tag`, { bearer: OWNER, json: { tagId: null } });
    expect(none.json().data).toEqual({ chunks: 0, total: 0, message: 'no matching followers' });
    await createFriend({ lineAccountId: account.id });
    const all = await call('POST', `/api/rich-menu-groups/${group.id}/apply-to-tag`, { bearer: OWNER, json: {} });
    expect(all.json().data).toEqual({ chunks: 1, total: 1 });
  });

  it('set-default: 全員の既定にし、同じアカウントのほかのグループの印を外す', async () => {
    const account = await createLineAccount();
    const other = await createGroupViaApi(account.id);
    await testDb().update(richMenuGroups).set({ isDefaultForAll: 1 }).where(eq(richMenuGroups.id, other.id));
    const group = await publishedGroup(account.id);
    const admin = await createStaff({ role: 'admin' });
    const res = await call('POST', `/api/rich-menu-groups/${group.id}/apply-to-tag`, {
      ...cookieSession(admin.apiKey),
      json: { mode: 'set-default' },
    });
    expect(res.json().data).toEqual({ mode: 'set-default', total: 0, chunks: 0, message: '全員のデフォルトに設定しました' });
    expect(lineApi.calls('POST', '/v2/bot/user/all/richmenu/richmenu-live')).toHaveLength(1);
    expect((await groupRow(group.id)).isDefaultForAll).toBe(1);
    expect((await groupRow(other.id)).isDefaultForAll).toBe(0);
  });

  it.each([
    [{ mode: 'x' }, "mode must be 'bulk-link' or 'set-default'"],
    [{ tagId: 1 }, 'tagId must be string or null'],
  ])('入力の誤り %j は 400', async (json, error) => {
    const account = await createLineAccount();
    const group = await publishedGroup(account.id);
    const res = await call('POST', `/api/rich-menu-groups/${group.id}/apply-to-tag`, { bearer: OWNER, json });
    expect(res.status).toBe(400);
    expect(res.json().error).toBe(error);
  });

  it('未公開は 400、無いグループは 404', async () => {
    const account = await createLineAccount();
    const draft = await createGroupViaApi(account.id);
    const res = await call('POST', `/api/rich-menu-groups/${draft.id}/apply-to-tag`, { bearer: OWNER, json: {} });
    expect(res.status).toBe(400);
    expect(res.json().error).toBe('group must be published before applying to friends');
    expect((await call('POST', '/api/rich-menu-groups/nope/apply-to-tag', { bearer: OWNER, json: {} })).status).toBe(404);
  });

  it('役割が staff なら 403（友だちの一括操作は owner と admin）、未認証は 401', async () => {
    const account = await createLineAccount();
    const group = await publishedGroup(account.id);
    const staff = await createStaff({ role: 'staff' });
    const res = await call('POST', `/api/rich-menu-groups/${group.id}/apply-to-tag`, { bearer: staff.apiKey, json: {} });
    expect(res.status).toBe(403);
    expect(res.json()).toEqual({ success: false, error: 'この操作にはowner権限が必要です' });
    expect(lineApi.requests).toHaveLength(0);
    expect((await call('POST', `/api/rich-menu-groups/${group.id}/apply-to-tag`, { json: {} })).status).toBe(401);
  });
});

describe('GET /api/rich-menu-groups/external', () => {
  it('LINE の一覧と既定と管理状態を突き合わせる', async () => {
    const account = await createLineAccount();
    const group = await createGroupViaApi(account.id);
    await testDb().update(richMenuPages).set({ lineRichmenuId: 'richmenu-managed' }).where(eq(richMenuPages.id, group.pages[0]!.id));
    const menu = (id: string) => ({ richMenuId: id, name: id, chatBarText: 'c', selected: false, size: { width: 2500, height: 843 }, areas: [{}, {}] });
    lineApi.on('GET', '/v2/bot/richmenu/list', { json: { richmenus: [menu('richmenu-managed'), menu('richmenu-orphan')] } });
    lineApi.on('GET', '/v2/bot/user/all/richmenu', { json: { richMenuId: 'richmenu-orphan' } });
    const res = await call('GET', `/api/rich-menu-groups/external?accountId=${account.id}`, { bearer: OWNER });
    expect(res.status).toBe(200);
    const data = res.json().data;
    expect(data.currentDefault).toBe('richmenu-orphan');
    expect(data.lineMenus[0]).toMatchObject({
      richMenuId: 'richmenu-managed',
      areasCount: 2,
      isCurrentDefault: false,
      adminManaged: true,
      adminInfo: { groupId: group.id, groupName: 'メインメニュー', pageName: 'ページ 1', groupStatus: 'draft' },
    });
    expect(data.lineMenus[1]).toMatchObject({ isCurrentDefault: true, adminManaged: false, adminInfo: null });
  });

  it('accountId なしは 400、アカウントなしは 404、一覧の失敗は 500、未認証は 401', async () => {
    expect((await call('GET', '/api/rich-menu-groups/external', { bearer: OWNER })).status).toBe(400);
    const missing = await call('GET', '/api/rich-menu-groups/external?accountId=nope', { bearer: OWNER });
    expect(missing.status).toBe(404);
    expect(missing.json().error).toBe('line account not found');
    const account = await createLineAccount();
    lineApi.on('GET', '/v2/bot/richmenu/list', { status: 401, json: {} });
    const failed = await call('GET', `/api/rich-menu-groups/external?accountId=${account.id}`, { bearer: OWNER });
    expect(failed.status).toBe(500);
    expect(failed.json().error).toBe('LINE rich menu list failed: 401');
    expect((await call('GET', `/api/rich-menu-groups/external?accountId=${account.id}`)).status).toBe(401);
  });
});

describe('DELETE /api/rich-menu-groups/external/:richMenuId', () => {
  it('管理外のメニューを消す。LINE の 404 も成功', async () => {
    const account = await createLineAccount();
    const res = await call('DELETE', `/api/rich-menu-groups/external/richmenu-x?accountId=${account.id}`, { bearer: OWNER });
    expect(res.json()).toEqual({ success: true });
    expect(lineApi.calls('DELETE', '/v2/bot/richmenu/richmenu-x')).toHaveLength(1);
    lineApi.on('DELETE', '/v2/bot/richmenu/richmenu-y', { status: 404, json: {} });
    expect((await call('DELETE', `/api/rich-menu-groups/external/richmenu-y?accountId=${account.id}`, { bearer: OWNER })).status).toBe(200);
  });

  it('管理下のメニューは 409、不正な ID は 400 で LINE に送らない、未認証は 401', async () => {
    const account = await createLineAccount();
    const group = await createGroupViaApi(account.id);
    await testDb().update(richMenuPages).set({ lineRichmenuId: 'richmenu-m' }).where(eq(richMenuPages.id, group.pages[0]!.id));
    const managed = await call('DELETE', `/api/rich-menu-groups/external/richmenu-m?accountId=${account.id}`, { bearer: OWNER });
    expect(managed.status).toBe(409);
    expect(managed.json().error).toContain('メインメニュー');
    const bad = await call('DELETE', `/api/rich-menu-groups/external/..%2Falias%2Fx?accountId=${account.id}`, { bearer: OWNER });
    expect(bad.status).toBe(400);
    expect(bad.json()).toEqual({ success: false, error: 'invalid richMenuId' });
    expect(lineApi.requests).toHaveLength(0);
    expect((await call('DELETE', `/api/rich-menu-groups/external/richmenu-x?accountId=${account.id}`)).status).toBe(401);
  });
});

describe('GET /api/rich-menu-groups/external/:richMenuId/image', () => {
  it('管理画面の cookie で、LINE の画像を中継する', async () => {
    const account = await createLineAccount();
    const staff = await createStaff();
    lineApi.on('GET', '/v2/bot/richmenu/richmenu-x/content', { text: 'PNG', headers: { 'content-type': 'image/jpeg' } });
    const res = await call('GET', `/api/rich-menu-groups/external/richmenu-x/image?accountId=${account.id}`, {
      cookies: { lh_admin_session: staff.apiKey },
    });
    expect(res.status).toBe(200);
    expect(res.text).toBe('PNG');
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('cache-control')).toBe('private, max-age=300');
    expect(lineApi.last()!.host).toBe('api-data.line.me');
  });

  it('認証が要る', async () => {
    const account = await createLineAccount();
    const res = await call('GET', `/api/rich-menu-groups/external/richmenu-x/image?accountId=${account.id}`);
    expect(res.status).toBe(401);
    expect(lineApi.requests).toHaveLength(0);
  });

  it.each(['..%2Fmessage%2F123', 'richmenu.x', 'a%20b'])('不正な ID %s は 400 で LINE に送らない', async (id) => {
    const account = await createLineAccount();
    const res = await call('GET', `/api/rich-menu-groups/external/${id}/image?accountId=${account.id}`, { bearer: OWNER });
    expect(res.status).toBe(400);
    expect(res.json().error).toBe('invalid richMenuId');
    expect(lineApi.requests).toHaveLength(0);
  });

  it('accountId なしは 400、上流の 404 は 404、ほかの失敗は 500', async () => {
    expect((await call('GET', '/api/rich-menu-groups/external/richmenu-x/image', { bearer: OWNER })).status).toBe(400);
    const account = await createLineAccount();
    lineApi.on('GET', '/v2/bot/richmenu/richmenu-gone/content', { status: 404, text: '' });
    const gone = await call('GET', `/api/rich-menu-groups/external/richmenu-gone/image?accountId=${account.id}`, { bearer: OWNER });
    expect(gone.status).toBe(404);
    expect(gone.json().error).toBe('LINE image fetch failed: 404');
    lineApi.on('GET', '/v2/bot/richmenu/richmenu-err/content', { status: 503, text: '' });
    expect((await call('GET', `/api/rich-menu-groups/external/richmenu-err/image?accountId=${account.id}`, { bearer: OWNER })).status).toBe(500);
  });
});

describe('POST /api/rich-menu-groups/import', () => {
  const lineMenu = (overrides: Record<string, unknown> = {}) => ({
    richMenuId: 'richmenu-ext',
    name: '外のメニュー',
    chatBarText: 'タップ',
    selected: true,
    size: { width: 2500, height: 843 },
    areas: [
      { bounds: { x: 0, y: 0, width: 1250, height: 843 }, action: { type: 'uri', uri: 'https://example.test/' } },
      { bounds: { x: 1250, y: 0, width: 1250, height: 843 }, action: { type: 'postback', data: 'a=1', displayText: '押した' } },
    ],
    ...overrides,
  });

  it('LINE のメニューを取り込み、画像を R2 に置いて公開済みのグループにする', async () => {
    const account = await createLineAccount();
    lineApi.on('GET', '/v2/bot/richmenu/richmenu-ext', { json: lineMenu() });
    lineApi.on('GET', '/v2/bot/richmenu/richmenu-ext/content', { text: 'JPEGDATA', headers: { 'content-type': 'image/jpeg' } });
    const res = await call('POST', `/api/rich-menu-groups/import?accountId=${account.id}&richMenuId=richmenu-ext`, { bearer: OWNER });
    expect(res.status).toBe(200);
    const { id, name } = res.json().data;
    expect(name).toBe('外のメニュー');
    expect(await groupRow(id)).toMatchObject({ status: 'published', size: 'compact', selected: 1, chatBarText: 'タップ' });
    const [page] = await pageRows(id);
    expect(page).toMatchObject({ name: 'ページ 1', lineRichmenuId: 'richmenu-ext', imageContentType: 'image/jpeg' });
    expect(page!.imageR2Key).toMatch(/\.jpg$/);
    expect(testImages().objects.has(page!.imageR2Key!)).toBe(true);
    const detail = (await call('GET', `/api/rich-menu-groups/${id}`, { bearer: OWNER })).json().data;
    expect(detail.pages[0].areas[1].actionData).toEqual({ data: 'a=1', displayText: '押した' });
    expect(lineApi.calls('POST', '/v2/bot/richmenu/alias')[0]!.json()).toEqual({
      richMenuAliasId: `lhx-${id.slice(0, 8)}-0`,
      richMenuId: 'richmenu-ext',
    });
  });

  it.each([
    ['対応外の寸法', { size: { width: 1200, height: 405 } }, '非対応サイズ 1200x405'],
    ['タブ切替', { areas: [{ bounds: { x: 0, y: 0, width: 1, height: 1 }, action: { type: 'richmenuswitch', richMenuAliasId: 'a', data: 'd' } }] }, 'タブ切替 (richmenuswitch)'],
    ['対応外のアクション', { areas: [{ bounds: { x: 0, y: 0, width: 1, height: 1 }, action: { type: 'camera', label: 'c' } }] }, '非対応アクション「camera」'],
  ])('%s は 400 で何も作らない', async (_label, overrides, error) => {
    const account = await createLineAccount();
    lineApi.on('GET', '/v2/bot/richmenu/richmenu-ext', { json: lineMenu(overrides) });
    const res = await call('POST', `/api/rich-menu-groups/import?accountId=${account.id}&richMenuId=richmenu-ext`, { bearer: OWNER });
    expect(res.status).toBe(400);
    expect(res.json().error).toContain(error);
    expect(await testDb().select().from(richMenuGroups)).toEqual([]);
  });

  it('管理中は 409、パラメータなしは 400、不正な ID は 400、詳細の失敗は 500、未認証は 401', async () => {
    const account = await createLineAccount();
    const group = await createGroupViaApi(account.id);
    await testDb().update(richMenuPages).set({ lineRichmenuId: 'richmenu-ext' }).where(eq(richMenuPages.id, group.pages[0]!.id));
    const managed = await call('POST', `/api/rich-menu-groups/import?accountId=${account.id}&richMenuId=richmenu-ext`, { bearer: OWNER });
    expect(managed.status).toBe(409);
    expect(managed.json().error).toBe('既に管理画面で管理中のメニューです: メインメニュー');
    const none = await call('POST', '/api/rich-menu-groups/import', { bearer: OWNER });
    expect(none.json()).toEqual({ success: false, error: 'accountId and richMenuId query params required' });
    const bad = await call('POST', `/api/rich-menu-groups/import?accountId=${account.id}&richMenuId=../message/1`, { bearer: OWNER });
    expect(bad.status).toBe(400);
    lineApi.on('GET', '/v2/bot/richmenu/richmenu-404', { status: 404, text: 'missing' });
    const failed = await call('POST', `/api/rich-menu-groups/import?accountId=${account.id}&richMenuId=richmenu-404`, { bearer: OWNER });
    expect(failed.status).toBe(500);
    expect(failed.json().error).toBe('LINE 詳細取得失敗: 404 missing');
    expect((await call('POST', `/api/rich-menu-groups/import?accountId=${account.id}&richMenuId=richmenu-ext`)).status).toBe(401);
  });
});

