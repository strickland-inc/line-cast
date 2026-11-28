// /admin/rich-menus の 3 画面。loader と action（認証、役割、アカウント、入力の誤り、DB と LINE への結果）、画面の表示、領域の編集のキー操作。
import '../happy';
import { richMenuGroups, richMenuPages } from '@schema';
import { eq } from 'void/db';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vite-plus/test';
import * as edit from '../../../pages/admin/rich-menus/edit.server';
import EditPage from '../../../pages/admin/rich-menus/edit';
import * as list from '../../../pages/admin/rich-menus/index.server';
import RichMenusPage from '../../../pages/admin/rich-menus/index';
import * as created from '../../../pages/admin/rich-menus/new.server';
import NewPage from '../../../pages/admin/rich-menus/new';
import { createGroupFromBody } from '../../../src/server/richmenus';
import { orderLineMenus } from '../../../src/server/richmenus/admin-views';
import { AreaEditor } from '../../../src/ui/delivery/rich-menus/AreaEditor';
import type { EditorArea } from '../../../src/ui/delivery/rich-menus/model';
import { createLineAccount, createStaff, lineApi, testDb, testImages } from '../../helpers';
import { click, key, mount, ssr } from '../dom';
import { callPage, loadProps } from './page-app';

async function seedGroup(accountId: string, name = 'メイン', status: 'draft' | 'published' = 'draft') {
  const g = await createGroupFromBody({
    accountId,
    name,
    chatBarText: 'メニュー',
    size: 'large',
    selected: true,
    pages: [{ name: 'ページ 1', orderIndex: 0, areas: [{ boundsX: 0, boundsY: 0, boundsWidth: 500, boundsHeight: 400, actionType: 'message', actionData: { text: 'こんにちは' } }] }],
  });
  if (status === 'published') await testDb().update(richMenuGroups).set({ status }).where(eq(richMenuGroups.id, g.id));
  return g;
}

function lineEmpty() {
  lineApi.on('GET', '/v2/bot/richmenu/list', { json: { richmenus: [] } });
  lineApi.on('GET', '/v2/bot/user/all/richmenu', { status: 404, json: { message: 'no default' } });
}

describe('/admin/rich-menus loader', () => {
  it('未ログインは /admin/login へ転送する', async () => {
    const res = await callPage(list, 'GET', '/admin/rich-menus');
    expect(res.status).toBe(302);
  });

  it('アカウント未選択なら何も読まない', async () => {
    const staff = await createStaff({ role: 'staff' });
    const props = await loadProps(list, '/admin/rich-menus', { apiKey: staff.apiKey });
    expect(props.accountId).toBeNull();
    expect(props.groups).toEqual([]);
    expect(props.line).toBeNull();
  });

  it('選択中のアカウントのグループと LINE の現状を、デフォルト、管理画面外、管理画面の順で返す', async () => {
    const a1 = await createLineAccount();
    const a2 = await createLineAccount();
    const g = await seedGroup(a1.id, '春のメニュー');
    await seedGroup(a2.id, '別のアカウント');
    await testDb().update(richMenuPages).set({ lineRichmenuId: 'richmenu-managed' }).where(eq(richMenuPages.groupId, g.id));
    const menu = (id: string, name: string) => ({ richMenuId: id, name, chatBarText: 'x', selected: false, size: { width: 2500, height: 1686 }, areas: [] });
    lineApi.on('GET', '/v2/bot/richmenu/list', { json: { richmenus: [menu('richmenu-managed', 'M'), menu('richmenu-ext', 'E'), menu('richmenu-def', 'D')] } });
    lineApi.on('GET', '/v2/bot/user/all/richmenu', { json: { richMenuId: 'richmenu-def' } });
    const staff = await createStaff({ role: 'admin' });
    const props = await loadProps(list, '/admin/rich-menus', { apiKey: staff.apiKey, accountId: a1.id });
    expect(props.groups.map((x: { name: string }) => x.name)).toEqual(['春のメニュー']);
    expect(props.line.menus.map((m: { richMenuId: string }) => m.richMenuId)).toEqual(['richmenu-def', 'richmenu-ext', 'richmenu-managed']);
    expect(props.line.externalCount).toBe(2);
    expect(props.line.menus[1].imageUrl).toBe(`/api/rich-menu-groups/external/richmenu-ext/image?accountId=${a1.id}`);
    expect(props.line.defaultMenu).toMatchObject({ richMenuId: 'richmenu-def', groupId: null });
  });

  it('LINE の取得に失敗しても、グループは返す', async () => {
    const a = await createLineAccount();
    await seedGroup(a.id);
    lineApi.on('GET', '/v2/bot/richmenu/list', { status: 500, text: 'down' });
    const staff = await createStaff({ role: 'staff' });
    const props = await loadProps(list, '/admin/rich-menus', { apiKey: staff.apiKey, accountId: a.id });
    expect(props.groups).toHaveLength(1);
    expect(props.line).toBeNull();
    expect(props.lineError).toBeTruthy();
    expect(props.groupsError).toBeNull();
  });

  it('並び替えは同じ区分の中で順を保つ', () => {
    const out = orderLineMenus([
      { id: 1, isCurrentDefault: false, adminManaged: true },
      { id: 2, isCurrentDefault: false, adminManaged: false },
      { id: 3, isCurrentDefault: true, adminManaged: true },
      { id: 4, isCurrentDefault: false, adminManaged: false },
    ]);
    expect(out.map((m) => m.id)).toEqual([3, 2, 4, 1]);
  });
});

describe('/admin/rich-menus actions', () => {
  it('友だちに表示は staff に 403', async () => {
    const a = await createLineAccount();
    const g = await seedGroup(a.id, 'x', 'published');
    const staff = await createStaff({ role: 'staff' });
    const res = await callPage(list, 'POST', '/admin/rich-menus?apply', { apiKey: staff.apiKey, accountId: a.id, json: { groupId: g.id, mode: 'all' } });
    expect(res.status).toBe(403);
  });

  it('下書きのメニューは友だちに表示できない（日本語の文）', async () => {
    const a = await createLineAccount();
    const g = await seedGroup(a.id);
    const admin = await createStaff({ role: 'admin' });
    const res = await callPage(list, 'POST', '/admin/rich-menus?apply', { apiKey: admin.apiKey, accountId: a.id, json: { groupId: g.id, mode: 'all' } });
    expect(res.status).toBe(400);
    expect(res.json().error).toBe('LINE に登録したメニューだけを友だちに表示できます。');
  });

  it('タグ指定なしの tag モードは 400。別のアカウントのメニューは 403', async () => {
    const a = await createLineAccount();
    const b = await createLineAccount();
    const g = await seedGroup(a.id, 'x', 'published');
    const owner = await createStaff({ role: 'owner' });
    expect((await callPage(list, 'POST', '/admin/rich-menus?apply', { apiKey: owner.apiKey, accountId: a.id, json: { groupId: g.id, mode: 'tag' } })).status).toBe(400);
    expect((await callPage(list, 'POST', '/admin/rich-menus?apply', { apiKey: owner.apiKey, accountId: b.id, json: { groupId: g.id, mode: 'all' } })).status).toBe(403);
  });

  it('登録済みのメニューに全員のデフォルトを設定すると LINE を呼び、人数 0 を返す', async () => {
    const a = await createLineAccount();
    const g = await seedGroup(a.id, 'x', 'published');
    await testDb().update(richMenuPages).set({ lineRichmenuId: 'richmenu-1' }).where(eq(richMenuPages.groupId, g.id));
    lineApi.on('POST', '/v2/bot/user/all/richmenu/richmenu-1', { json: {} });
    const owner = await createStaff({ role: 'owner' });
    const res = await callPage(list, 'POST', '/admin/rich-menus?apply', { apiKey: owner.apiKey, accountId: a.id, json: { groupId: g.id, mode: 'default' } });
    expect(res.status).toBe(200);
    expect(res.shared.deliveryResult).toMatchObject({ kind: 'richMenuApply', apply: { mode: 'set-default', total: 0 } });
    expect(lineApi.calls().some((r) => r.path === '/v2/bot/user/all/richmenu/richmenu-1')).toBe(true);
    const [row] = await testDb().select().from(richMenuGroups).where(eq(richMenuGroups.id, g.id));
    expect(row!.isDefaultForAll).toBe(1);
  });

  it('下書きは削除でき、登録済みは 409 の日本語で断る', async () => {
    const a = await createLineAccount();
    const draft = await seedGroup(a.id, 'd');
    const pub = await seedGroup(a.id, 'p', 'published');
    const staff = await createStaff({ role: 'staff' });
    const bad = await callPage(list, 'POST', '/admin/rich-menus?delete', { apiKey: staff.apiKey, accountId: a.id, json: { groupId: pub.id } });
    expect(bad.status).toBe(409);
    expect(bad.json().error).toMatch(/取り下げ/);
    expect((await callPage(list, 'POST', '/admin/rich-menus?delete', { apiKey: staff.apiKey, accountId: a.id, json: { groupId: draft.id } })).status).toBe(200);
    expect(await testDb().select().from(richMenuGroups).where(eq(richMenuGroups.id, draft.id))).toHaveLength(0);
  });

  it('管理画面外のメニューを LINE から削除する。ID の形が悪いと 400', async () => {
    const a = await createLineAccount();
    lineApi.on('DELETE', '/v2/bot/richmenu/richmenu-ext', { json: {} });
    const staff = await createStaff({ role: 'staff' });
    expect((await callPage(list, 'POST', '/admin/rich-menus?deleteExternal', { apiKey: staff.apiKey, accountId: a.id, json: { richMenuId: '../x' } })).status).toBe(400);
    expect((await callPage(list, 'POST', '/admin/rich-menus?deleteExternal', { apiKey: staff.apiKey, accountId: a.id, json: { richMenuId: 'richmenu-ext' } })).status).toBe(200);
    expect(lineApi.calls().some((r) => r.method === 'DELETE' && r.path === '/v2/bot/richmenu/richmenu-ext')).toBe(true);
  });
});

describe('/admin/rich-menus/new', () => {
  it('テンプレートから作り、選択中のアカウントで、編集へ 303', async () => {
    const a = await createLineAccount();
    const staff = await createStaff({ role: 'staff' });
    const res = await callPage(created, 'POST', '/admin/rich-menus/new?create', { apiKey: staff.apiKey, accountId: a.id, json: { name: ' 春 ', chatBarText: 'メニュー', selected: true, templateKey: 'compact-3x1' } });
    expect(res.status).toBe(303);
    const id = new URL(res.headers.get('location')!, 'https://x').searchParams.get('id')!;
    const [g] = await testDb().select().from(richMenuGroups).where(eq(richMenuGroups.id, id));
    expect(g).toMatchObject({ name: '春', accountId: a.id, size: 'compact', selected: 1, status: 'draft' });
    const pages = await testDb().select().from(richMenuPages).where(eq(richMenuPages.groupId, id));
    expect(pages).toHaveLength(1);
  });

  it('名前が空、文言が 15 字、アカウント未選択、テンプレート不明はそれぞれ 400', async () => {
    const a = await createLineAccount();
    const staff = await createStaff({ role: 'staff' });
    const post = (accountId: string | null, json: Record<string, unknown>) => callPage(created, 'POST', '/admin/rich-menus/new?create', { apiKey: staff.apiKey, accountId, json });
    const ok = { name: 'a', chatBarText: 'b', selected: true, templateKey: 'large-2x2' };
    expect((await post(a.id, { ...ok, name: ' ' })).json().error).toBe('メニュー名を入力してください。');
    expect((await post(a.id, { ...ok, chatBarText: 'あ'.repeat(15) })).status).toBe(400);
    expect((await post(null, ok)).json().error).toBe('LINE アカウントを選んでください。');
    expect((await post(a.id, { ...ok, templateKey: 'nope' })).status).toBe(400);
  });

  it('画面: h1 は 1 つ、7 テンプレートのラジオ、アカウント未選択では作成を押せない', () => {
    const root = ssr(<NewPage accountId={null} account={null} />);
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(root.querySelectorAll('input[type=radio]')).toHaveLength(7);
    expect(root.querySelectorAll('.lc-rm-template-preview')).toHaveLength(7);
    expect(root.querySelector('button[type=submit]')!.hasAttribute('disabled')).toBe(true);
    expect((root.querySelector('input[maxlength="14"]') as HTMLInputElement).value).toBe('メニュー');
  });
});

const tinyPng = (width: number, height: number) => {
  const b = new Uint8Array(32);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, width);
  new DataView(b.buffer).setUint32(20, height);
  return b;
};

describe('/admin/rich-menus/edit loader と action', () => {
  it('id なし、見つからない、別のアカウントを区別する', async () => {
    const a = await createLineAccount();
    const b = await createLineAccount();
    const g = await seedGroup(a.id);
    const staff = await createStaff({ role: 'staff' });
    const load = (url: string, accountId: string) => loadProps(edit, url, { apiKey: staff.apiKey, accountId });
    expect((await load('/admin/rich-menus/edit', a.id)).state).toBe('missing-id');
    expect((await load('/admin/rich-menus/edit?id=nope', a.id)).state).toBe('not-found');
    expect((await load(`/admin/rich-menus/edit?id=${g.id}`, b.id)).state).toBe('other-account');
    const ok = await load(`/admin/rich-menus/edit?id=${g.id}`, a.id);
    expect(ok.state).toBe('ok');
    expect(ok.group.pages[0].areas).toHaveLength(1);
  });

  it('下書き保存はページと領域を置き換え、仮のページは採番される。isDefaultForAll は変わらない', async () => {
    const a = await createLineAccount();
    const g = await seedGroup(a.id);
    await testDb().update(richMenuGroups).set({ isDefaultForAll: 1 }).where(eq(richMenuGroups.id, g.id));
    const staff = await createStaff({ role: 'staff' });
    const body = {
      groupId: g.id,
      name: '新しい名前',
      chatBarText: 'タップ',
      selected: false,
      pages: [
        { id: g.pages[0]!.id, name: 'ページ 1', orderIndex: 0, areas: [{ boundsX: 0, boundsY: 0, boundsWidth: 1250, boundsHeight: 843, actionType: 'uri', actionData: { uri: 'https://example.com' } }] },
        { name: 'ページ 2', orderIndex: 1, areas: [] },
      ],
    };
    const res = await callPage(edit, 'POST', '/admin/rich-menus/edit?save', { apiKey: staff.apiKey, accountId: a.id, json: body });
    expect(res.status).toBe(200);
    const result = res.shared.deliveryResult as { group: { pages: Array<{ id: string }>; isDefaultForAll: boolean; name: string } };
    expect(result.group.pages).toHaveLength(2);
    expect(result.group.pages[0]!.id).toBe(g.pages[0]!.id);
    expect(result.group.isDefaultForAll).toBe(true);
    expect(result.group.name).toBe('新しい名前');
  });

  it('保存の誤りは日本語の 400（はみ出し、名前、別のアカウント）', async () => {
    const a = await createLineAccount();
    const b = await createLineAccount();
    const g = await seedGroup(a.id);
    const staff = await createStaff({ role: 'staff' });
    const page = { id: g.pages[0]!.id, name: 'ページ 1', orderIndex: 0 };
    const base = { groupId: g.id, name: 'x', chatBarText: 'y', selected: true };
    const out = await callPage(edit, 'POST', '/admin/rich-menus/edit?save', { apiKey: staff.apiKey, accountId: a.id, json: { ...base, pages: [{ ...page, areas: [{ boundsX: 2400, boundsY: 0, boundsWidth: 500, boundsHeight: 100, actionType: 'message', actionData: { text: '' } }] }] } });
    expect(out.status).toBe(400);
    expect(out.json().error).toContain('はみ出して');
    const noName = await callPage(edit, 'POST', '/admin/rich-menus/edit?save', { apiKey: staff.apiKey, accountId: a.id, json: { ...base, name: '', pages: [{ ...page, areas: [] }] } });
    expect(noName.json().error).toBe('メニュー名を入力してください。');
    const other = await callPage(edit, 'POST', '/admin/rich-menus/edit?save', { apiKey: staff.apiKey, accountId: b.id, json: { ...base, pages: [{ ...page, areas: [] }] } });
    expect(other.status).toBe(403);
  });

  it('画像: PNG を保存し、種類違いと大きさ違いは日本語で断る', async () => {
    const a = await createLineAccount();
    const g = await seedGroup(a.id);
    const staff = await createStaff({ role: 'staff' });
    const send = (bytes: Uint8Array, type: string, pageId = g.pages[0]!.id) => {
      const form = new FormData();
      form.set('groupId', g.id);
      form.set('pageId', pageId);
      form.set('file', new File([bytes], 'a.png', { type }));
      return callPage(edit, 'POST', '/admin/rich-menus/edit?uploadImage', { apiKey: staff.apiKey, accountId: a.id, body: form });
    };
    const bad = await send(tinyPng(2500, 1686), 'image/gif');
    expect(bad.status).toBe(400);
    expect(bad.json().error).toBe('画像は PNG か JPEG にしてください。');
    expect((await send(tinyPng(2500, 843), 'image/png')).json().error).toContain('2500×1686');
    expect((await send(tinyPng(100, 100), 'image/png')).json().error).toContain('画像の大きさが合いません');
    expect((await send(tinyPng(2500, 1686), 'image/png', 'tmp-1')).json().error).toContain('下書き保存');
    const ok = await send(tinyPng(2500, 1686), 'image/png');
    expect(ok.status).toBe(200);
    const [p] = await testDb().select().from(richMenuPages).where(eq(richMenuPages.id, g.pages[0]!.id));
    expect(p!.imageR2Key).toMatch(/^rich-menus\//);
    void testImages;
  });

  it('登録すると LINE を呼んで公開済みになり、取り下げると下書きへ戻る', async () => {
    const a = await createLineAccount();
    const g = await seedGroup(a.id);
    const key = 'rich-menus/x/img.png';
    await testDb().update(richMenuPages).set({ imageR2Key: key, imageContentType: 'image/png' }).where(eq(richMenuPages.groupId, g.id));
    lineApi.on('POST', '/v2/bot/richmenu', { json: { richMenuId: 'richmenu-new' } });
    lineApi.on('POST', '/v2/bot/richmenu/richmenu-new/content', { json: {} });
    lineApi.on('POST', '/v2/bot/richmenu/alias', { json: {} });
    lineApi.on('DELETE', /\/v2\/bot\/richmenu\/alias\/.*/, { json: {} });
    lineApi.on('DELETE', /\/v2\/bot\/richmenu\/.*/, { json: {} });
    lineApi.on('GET', '/v2/bot/user/all/richmenu', { status: 404, json: {} });
    const staff = await createStaff({ role: 'staff' });
    const { testImages: images } = await import('../../helpers');
    await images().put(key, tinyPng(2500, 1686), { httpMetadata: { contentType: 'image/png' } });
    const pub = await callPage(edit, 'POST', '/admin/rich-menus/edit?publish', { apiKey: staff.apiKey, accountId: a.id, json: { groupId: g.id } });
    expect(pub.status).toBe(200);
    expect((pub.shared.deliveryResult as { group: { status: string } }).group.status).toBe('published');
    const un = await callPage(edit, 'POST', '/admin/rich-menus/edit?unpublish', { apiKey: staff.apiKey, accountId: a.id, json: { groupId: g.id } });
    expect(un.status).toBe(200);
    expect((un.shared.deliveryResult as { group: { status: string }; warnings: string[] }).group.status).toBe('draft');
  });

  it('全体の削除はメニュー名の一致が要る。登録済みは断る', async () => {
    const a = await createLineAccount();
    const g = await seedGroup(a.id, '消すメニュー');
    const pub = await seedGroup(a.id, '登録済み', 'published');
    const staff = await createStaff({ role: 'staff' });
    const del = (groupId: string, confirmName: string) => callPage(edit, 'POST', '/admin/rich-menus/edit?delete', { apiKey: staff.apiKey, accountId: a.id, json: { groupId, confirmName } });
    expect((await del(g.id, 'ちがう')).json().error).toBe('入力したメニュー名が一致しません。');
    expect((await del(pub.id, '登録済み')).status).toBe(409);
    const ok = await del(g.id, '消すメニュー');
    expect(ok.status).toBe(303);
    expect(ok.headers.get('location')).toBe('/admin/rich-menus');
  });
});

const props = (over: Record<string, unknown> = {}) =>
  ({
    viewer: { role: 'owner', canManage: true },
    accountId: 'a1',
    account: { id: 'a1', name: 'デモ' },
    groups: [],
    groupsError: null,
    line: null,
    lineError: null,
    tags: [],
    ...over,
  }) as never;

describe('RichMenusPage', () => {
  it('アカウント未選択は案内、h1 は 1 つ', () => {
    const root = ssr(<RichMenusPage {...props({ accountId: null, account: null })} />);
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(root.textContent).toContain('アカウントを選択してください');
    expect(root.textContent).not.toContain('新規作成');
  });

  it('グループの読み込みの失敗と LINE の失敗を別々の通知にする', () => {
    const root = ssr(<RichMenusPage {...props({ groupsError: 'db down', lineError: 'LINE rich menu list failed: 500' })} />);
    expect(root.textContent).toContain('リッチメニューを読み込めませんでした');
    expect(root.textContent).toContain('LINE 公式アカウントの状態取得に失敗しました');
  });

  it('カードに状態、文言、サイズ、初期表示。登録済みだけ「友だちに表示」。staff には出さない', () => {
    const groups = [
      { id: 'g1', name: '春', chatBarText: 'メニュー', size: 'large', status: 'published', isDefaultForAll: true, selected: true, thumbnailUrl: '/api/rich-menu-images/rich-menus/a.png', updatedAt: '' },
      { id: 'g2', name: '夏', chatBarText: 'もっと', size: 'compact', status: 'draft', isDefaultForAll: false, selected: false, thumbnailUrl: null, updatedAt: '' },
    ];
    const root = ssr(<RichMenusPage {...props({ groups })} />);
    expect(root.textContent).toContain('LINE 登録済み');
    expect(root.textContent).toContain('下書き');
    expect(root.textContent).toContain('2500×843');
    expect(root.textContent).toContain('全員のデフォルト');
    expect(root.querySelector('img[alt="メニュー「春」のサムネイル"]')).not.toBeNull();
    expect([...root.querySelectorAll('button')].filter((b) => b.textContent === '友だちに表示')).toHaveLength(1);
    const staffRoot = ssr(<RichMenusPage {...props({ groups, viewer: { role: 'staff', canManage: false } })} />);
    expect([...staffRoot.querySelectorAll('button')].some((b) => b.textContent === '友だちに表示')).toBe(false);
    expect(staffRoot.textContent).toContain('閲覧のみ');
  });

  it('LINE の表: DEFAULT バッジ、画像の alt、管理状態', () => {
    const m = (id: string, over = {}) => ({ richMenuId: id, name: id, chatBarText: 'c', selected: false, size: { width: 2500, height: 843 }, areasCount: 3, isCurrentDefault: false, adminManaged: false, adminInfo: null, imageUrl: `/x/${id}`, ...over });
    const line = { menus: [m('d', { isCurrentDefault: true }), m('e'), m('g', { adminManaged: true, adminInfo: { groupId: 'g1', groupName: '春', pageName: 'ページ 1', groupStatus: 'published' } })], defaultMenu: { richMenuId: 'd', name: 'd', groupId: null, groupName: null }, externalCount: 2 };
    const root = ssr(<RichMenusPage {...props({ line })} />);
    expect(root.textContent).toContain('DEFAULT');
    expect(root.textContent).toContain('管理画面外');
    expect(root.textContent).toContain('3 個');
    expect(root.querySelectorAll('img[alt^="メニュー「"]')).toHaveLength(3);
    expect(root.querySelectorAll('h2').length).toBeGreaterThanOrEqual(2);
  });
});

describe('EditPage の表示', () => {
  const group = {
    id: 'g1', accountId: 'a1', name: '春', chatBarText: 'メニュー', size: 'large', isDefaultForAll: false, selected: true, status: 'draft',
    pages: [{ id: 'p1', orderIndex: 0, name: 'ページ 1', imageR2Key: null, areas: [{ boundsX: 0, boundsY: 0, boundsWidth: 1250, boundsHeight: 843, actionType: 'message', actionData: { text: 'a' } }] }],
  };
  const base = { viewer: { role: 'staff', canManage: false }, accountId: 'a1', account: { id: 'a1', name: 'デモ' }, id: 'g1' };

  it('編集できる状態: h1 は 1 つ、タブ、領域の一覧と追加、危険な操作', () => {
    const root = ssr(<EditPage {...({ ...base, state: 'ok', group } as never)} />);
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(root.querySelector('[role=tab]')).not.toBeNull();
    expect(root.textContent).toContain('領域 1：x 0, y 0, 幅 1250, 高さ 843');
    expect(root.textContent).toContain('領域を追加');
    expect(root.textContent).toContain('危険な操作');
    expect(root.textContent).toContain('LINE に登録');
    expect([...root.querySelectorAll('button')].some((b) => b.textContent === 'LINE から取り下げ')).toBe(false);
    expect((root.querySelector('input[type=file]') as HTMLInputElement).disabled).toBe(false);
  });

  it('id なしと見つからない状態', () => {
    expect(ssr(<EditPage {...({ ...base, id: '', state: 'missing-id', group: null } as never)} />).textContent).toContain('id クエリパラメータが必要です');
    expect(ssr(<EditPage {...({ ...base, state: 'not-found', group: null } as never)} />).textContent).toContain('一覧へ戻る');
  });
});

function Harness({ initial, onChange, preview = false, onPreview }: { initial: EditorArea[]; onChange?: (a: EditorArea[]) => void; preview?: boolean; onPreview?: (a: EditorArea) => void }) {
  const [areas, setAreas] = useState(initial);
  const [sel, setSel] = useState<string | null>(null);
  return (
    <AreaEditor size="large" imageUrl={null} imageAlt="画像" areas={areas} selectedId={sel} onSelect={setSel} onAreasChange={(a) => { setAreas(a); onChange?.(a); }} preview={preview} onPreviewAction={onPreview} />
  );
}
const area = (id: string, x = 0, y = 0): EditorArea => ({ id, x, y, width: 1250, height: 843, actionType: 'message', actionData: { text: '' } });

describe('AreaEditor のキーボード操作', () => {
  const list = (c: HTMLElement) => [...c.querySelectorAll<HTMLButtonElement>('.lc-rm-list__item')];
  const live = (c: HTMLElement) => c.querySelector('[role=status]')!.textContent;

  it('一覧の領域を選び、矢印で動かし、Alt + 矢印で大きさを変え、読み上げに知らせる', () => {
    const m = mount(<Harness initial={[area('a'), area('b', 1250, 843)]} />);
    const items = list(m.container);
    expect(items).toHaveLength(2);
    click(items[1]!);
    expect(items[1]!.getAttribute('aria-pressed')).toBe('true');
    expect(live(m.container)).toContain('領域 2：x 1250, y 843, 幅 1250, 高さ 843');
    key(list(m.container)[1]!, 'ArrowLeft');
    expect(live(m.container)).toBe('領域 2：x 1240, y 843, 幅 1250, 高さ 843');
    key(list(m.container)[1]!, 'ArrowUp', { shiftKey: true });
    expect(live(m.container)).toBe('領域 2：x 1240, y 793, 幅 1250, 高さ 843');
    key(list(m.container)[1]!, 'ArrowRight', { altKey: true });
    expect(live(m.container)).toBe('領域 2：x 1240, y 793, 幅 1260, 高さ 843');
    key(list(m.container)[1]!, 'ArrowDown', { altKey: true, shiftKey: true });
    expect(live(m.container)).toContain('高さ 893');
    m.unmount();
  });

  it('画像の端で止まる', () => {
    const m = mount(<Harness initial={[area('a', 1250, 0)]} />);
    click(list(m.container)[0]!);
    key(list(m.container)[0]!, 'ArrowRight', { shiftKey: true });
    key(list(m.container)[0]!, 'ArrowRight', { shiftKey: true });
    expect(live(m.container)).toBe('領域 1：x 1250, y 0, 幅 1250, 高さ 843');
    m.unmount();
  });

  it('Escape で選択を外し、Delete で消して「領域を追加」へフォーカスを移す', () => {
    const changes: EditorArea[][] = [];
    const m = mount(<Harness initial={[area('a'), area('b', 1250, 0)]} onChange={(a) => changes.push(a)} />);
    click(list(m.container)[0]!);
    key(list(m.container)[0]!, 'Escape');
    expect(list(m.container)[0]!.getAttribute('aria-pressed')).toBe('false');
    click(list(m.container)[0]!);
    key(list(m.container)[0]!, 'Delete');
    expect(changes.at(-1)!.map((a) => a.id)).toEqual(['b']);
    expect(live(m.container)).toBe('領域 1を削除しました。');
    expect(document.activeElement?.textContent).toContain('領域を追加');
    m.unmount();
  });

  it('「領域を追加」は既定の長方形を足して選ぶ。20 個で押せなくなる', () => {
    const m = mount(<Harness initial={[area('a')]} />);
    const add = [...m.container.querySelectorAll('button')].find((b) => b.textContent?.includes('領域を追加'))!;
    click(add);
    expect(list(m.container)).toHaveLength(2);
    expect(list(m.container)[1]!.getAttribute('aria-pressed')).toBe('true');
    expect(live(m.container)).toContain('を追加しました');
    m.unmount();
    const full = mount(<Harness initial={Array.from({ length: 20 }, (_, i) => area(`a${i}`))} />);
    expect([...full.container.querySelectorAll('button')].find((b) => b.textContent?.includes('領域を追加'))!.disabled).toBe(true);
    full.unmount();
  });

  it('各領域に「領域 N」の名前を描く。プレビュー中は押すと動作を知らせ、編集しない', () => {
    const onPreview = vi.fn();
    const m = mount(<Harness initial={[area('a')]} preview onPreview={onPreview} />);
    expect(m.container.querySelector('.lc-rm-area__name')!.textContent).toBe('領域 1');
    click(list(m.container)[0]!);
    expect(onPreview).toHaveBeenCalledTimes(1);
    key(list(m.container)[0]!, 'Delete');
    expect(list(m.container)).toHaveLength(1);
    m.unmount();
  });
});
