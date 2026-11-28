// /admin/booking/menus/staff の loader と action、描画。
// 保存の約束: スタッフごとに全行を取り直してからこのメニューの行だけ差し替える。取り直しに失敗したら何も書かない。
import '../happy';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as page from '../../../pages/admin/booking/menus/staff.server';
import MenuStaffPage from '../../../pages/admin/booking/menus/staff';
import { getStaffMenus, putStaffMenus } from '../../../src/server/booking/salon-admin';
import { createLineAccount, createStaff } from '../../helpers';
import { insertMenu, insertSalonStaff, offerMenu, rows } from '../../booking/salon-fixtures';
import { headingOrderOk, headings, ssrPage } from '../analytics/render';
import { callPage, loadProps } from './page-app';

// 管理 API の2つを、そのまま呼びつつ、呼び出しの数と失敗を差し込めるようにする
vi.mock('../../../src/server/booking/salon-admin', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../src/server/booking/salon-admin')>();
  return { ...real, getStaffMenus: vi.fn(real.getStaffMenus), putStaffMenus: vi.fn(real.putStaffMenus) };
});

const real = await vi.importActual<typeof import('../../../src/server/booking/salon-admin')>('../../../src/server/booking/salon-admin');

beforeEach(() => {
  vi.mocked(getStaffMenus).mockReset().mockImplementation(real.getStaffMenus);
  vi.mocked(putStaffMenus).mockReset().mockImplementation(real.putStaffMenus);
});

const failing = () => Response.json({ error: 'boom' }, { status: 500 });

async function world(role: 'owner' | 'admin' | 'staff' = 'staff') {
  const member = await createStaff({ role });
  const account = await createLineAccount();
  const other = await createLineAccount();
  const menu = await insertMenu(account.id, { duration: 60, price: 5000 });
  const menu2 = await insertMenu(account.id, { duration: 30, price: 2000 });
  const a = await insertSalonStaff(account.id);
  const b = await insertSalonStaff(account.id);
  const foreign = await insertSalonStaff(other.id);
  const foreignMenu = await insertMenu(other.id);
  await offerMenu(a, menu);
  await offerMenu(a, menu2);
  await offerMenu(b, menu2);
  return { member, account, other, menu, menu2, a, b, foreign, foreignMenu, opts: { apiKey: member.apiKey, accountId: account.id } };
}

const url = (menuId: string) => `/admin/booking/menus/staff?menu_id=${menuId}`;
const save = (w: Awaited<ReturnType<typeof world>>, rowsBody: unknown[], menuId = w.menu) =>
  callPage(page, 'POST', '/admin/booking/menus/staff?save', { ...w.opts, json: { menu_id: menuId, rows: rowsBody } });

const menuRow = (staffId: string, menuId: string) =>
  rows<{ is_offered: number; override_duration_minutes: number | null; override_price: number | null }>(
    sql`SELECT is_offered, override_duration_minutes, override_price FROM staff_menus WHERE staff_id = ${staffId} AND menu_id = ${menuId}`,
  ).then((r) => r[0]);

describe('loader', () => {
  it('未ログインは /admin/login へ', async () => {
    const res = await callPage(page, 'GET', url('x'));
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/admin/login');
  });

  it('メニューと、選択中のアカウントのスタッフ全員（提供しない人も）を出す。別のアカウントのスタッフは出さない', async () => {
    const w = await world();
    const props = await loadProps(page, url(w.menu), w.opts);
    expect(props.status).toBe('ok');
    expect(props.menu).toMatchObject({ id: w.menu, duration_minutes: 60, base_price: 5000 });
    const byId = new Map(props.rows.map((r: { staff_id: string; is_offered: number }) => [r.staff_id, r.is_offered]));
    expect([...byId.keys()].sort()).toEqual([w.a, w.b].sort());
    expect(byId.get(w.a)).toBe(1);
    expect(byId.get(w.b)).toBe(0);
  });

  it('別のアカウントのメニューは ID を直しても開けない', async () => {
    const w = await world();
    const props = await loadProps(page, url(w.foreignMenu), w.opts);
    expect(props.status).toBe('not-found');
    expect(props.menu).toBeNull();
    expect(props.rows).toEqual([]);
  });

  it('メニューが指定されていない、アカウントが選ばれていない、アカウントが無い、の状態', async () => {
    const w = await world();
    expect((await loadProps(page, '/admin/booking/menus/staff', w.opts)).status).toBe('no-menu');
    expect((await loadProps(page, url(w.menu), { apiKey: w.member.apiKey, accountId: null })).status).toBe('no-account');
    const ghost = await loadProps(page, url(w.menu), { apiKey: w.member.apiKey, accountId: 'no-such-account' });
    expect(['no-account', 'forbidden']).toContain(ghost.status);
    expect(ghost.rows).toEqual([]);
  });
});

describe('save', () => {
  it('誰でも保存できる。提供、所要分、料金の上書きが DB に入り、ほかのメニューの行は変わらない', async () => {
    for (const role of ['owner', 'admin', 'staff'] as const) {
      const w = await world(role);
      const res = await save(w, [
        { staff_id: w.a, is_offered: true, override_duration_minutes: '45', override_price: '4500' },
        { staff_id: w.b, is_offered: true, override_duration_minutes: '', override_price: '' },
      ]);
      expect(res.status, role).toBeLessThan(300);
      expect(await menuRow(w.a, w.menu)).toEqual({ is_offered: 1, override_duration_minutes: 45, override_price: 4500 });
      expect(await menuRow(w.b, w.menu)).toEqual({ is_offered: 1, override_duration_minutes: null, override_price: null });
      // メニュー2の提供は残る
      expect(await menuRow(w.a, w.menu2)).toMatchObject({ is_offered: 1 });
      expect(await menuRow(w.b, w.menu2)).toMatchObject({ is_offered: 1 });
    }
  });

  it('提供を外すと is_offered が 0 になり、上書きの値は空にできる', async () => {
    const w = await world();
    await save(w, [{ staff_id: w.a, is_offered: true, override_duration_minutes: '45', override_price: '' }]);
    const res = await save(w, [{ staff_id: w.a, is_offered: false, override_duration_minutes: '', override_price: '' }]);
    expect(res.status).toBeLessThan(300);
    expect(await menuRow(w.a, w.menu)).toEqual({ is_offered: 0, override_duration_minutes: null, override_price: null });
  });

  it('取り直した行と同じ内容のスタッフは書かない', async () => {
    const w = await world();
    const res = await save(w, [
      { staff_id: w.a, is_offered: true, override_duration_minutes: '', override_price: '' },
      { staff_id: w.b, is_offered: false, override_duration_minutes: '', override_price: '' },
    ]);
    expect(res.status).toBeLessThan(300);
    expect(vi.mocked(getStaffMenus)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(putStaffMenus)).not.toHaveBeenCalled();
    // 1人だけ変えると、その1人だけ書く
    await save(w, [
      { staff_id: w.a, is_offered: true, override_duration_minutes: '50', override_price: '' },
      { staff_id: w.b, is_offered: false, override_duration_minutes: '', override_price: '' },
    ]);
    expect(vi.mocked(putStaffMenus)).toHaveBeenCalledTimes(1);
  });

  it('入力の誤りはスタッフの名前つきの文で欄ごとに返し、何も書かない', async () => {
    const w = await world();
    const res = await save(w, [
      { staff_id: w.a, is_offered: true, override_duration_minutes: '99999', override_price: '-1' },
      { staff_id: w.b, is_offered: true, override_duration_minutes: 'abc', override_price: '' },
    ]);
    expect(res.status).toBe(422);
    const errors = res.json().errors as Record<string, string>;
    expect(Object.keys(errors).sort()).toEqual(['rows.0.override_duration_minutes', 'rows.0.override_price', 'rows.1.override_duration_minutes']);
    expect(errors['rows.0.override_duration_minutes']).toContain('担当');
    expect(errors['rows.0.override_duration_minutes']).toContain('1〜1440');
    expect(vi.mocked(getStaffMenus)).not.toHaveBeenCalled();
    expect(vi.mocked(putStaffMenus)).not.toHaveBeenCalled();
    expect(await menuRow(w.a, w.menu)).toMatchObject({ override_duration_minutes: null });
  });

  it('別のアカウントのスタッフを混ぜると 404 で止まり、どのスタッフも書かない', async () => {
    const w = await world();
    const res = await save(w, [
      { staff_id: w.a, is_offered: true, override_duration_minutes: '45', override_price: '' },
      { staff_id: w.foreign, is_offered: true, override_duration_minutes: '45', override_price: '' },
    ]);
    expect(res.status).toBe(404);
    expect(res.text).toContain('このアカウントのスタッフではありません');
    expect(await menuRow(w.a, w.menu)).toMatchObject({ override_duration_minutes: null });
    expect(await menuRow(w.foreign, w.menu)).toBeUndefined();
  });

  it('同じスタッフを2行送ると 404', async () => {
    const w = await world();
    const res = await save(w, [
      { staff_id: w.a, is_offered: true, override_duration_minutes: '45', override_price: '' },
      { staff_id: w.a, is_offered: true, override_duration_minutes: '50', override_price: '' },
    ]);
    expect(res.status).toBe(404);
    expect(vi.mocked(putStaffMenus)).not.toHaveBeenCalled();
  });

  it('別のアカウントのメニューは 404、アカウント未選択は 400', async () => {
    const w = await world();
    const foreignMenu = await save(w, [{ staff_id: w.a, is_offered: true }], w.foreignMenu);
    expect(foreignMenu.status).toBe(404);
    expect(foreignMenu.text).toContain('メニューが見つかりません');
    const none = await callPage(page, 'POST', '/admin/booking/menus/staff?save', { apiKey: w.member.apiKey, accountId: null, json: { menu_id: w.menu, rows: [] } });
    expect(none.status).toBe(400);
  });

  it('1人でも取り直しに失敗したら、保存を止める。古い行で上書きしない', async () => {
    const w = await world();
    // 2人目の取り直しだけ失敗させる
    let n = 0;
    vi.mocked(getStaffMenus).mockImplementation(async (c) => (++n === 2 ? failing() : real.getStaffMenus(c)));
    const res = await save(w, [
      { staff_id: w.a, is_offered: true, override_duration_minutes: '45', override_price: '' },
      { staff_id: w.b, is_offered: true, override_duration_minutes: '30', override_price: '' },
    ]);
    expect(res.status).toBe(422);
    expect(res.text).toContain('保存を中止しました');
    expect(res.text).toContain('何も変更していません');
    expect(vi.mocked(putStaffMenus)).not.toHaveBeenCalled();
    expect(await menuRow(w.a, w.menu)).toMatchObject({ override_duration_minutes: null });
    expect(await menuRow(w.b, w.menu)).toBeUndefined();
  });

  it('書き込みが1人だけ失敗したら、名前を挙げ、書けた人数を伝える', async () => {
    const w = await world();
    let n = 0;
    vi.mocked(putStaffMenus).mockImplementation(async (c) => (++n === 2 ? failing() : real.putStaffMenus(c)));
    const res = await save(w, [
      { staff_id: w.a, is_offered: true, override_duration_minutes: '45', override_price: '' },
      { staff_id: w.b, is_offered: true, override_duration_minutes: '30', override_price: '' },
    ]);
    expect(res.status).toBe(409);
    expect(res.text).toContain('保存できた1人分は反映されています');
    expect(await menuRow(w.a, w.menu)).toMatchObject({ override_duration_minutes: 45 });
    expect(await menuRow(w.b, w.menu)).toBeUndefined();
  });
});

describe('描画', () => {
  it('h1は1つで、見出しの順が飛ばない。スタッフごとに提供の欄と上書きの欄がある', async () => {
    const w = await world();
    const props = await loadProps(page, url(w.menu), w.opts);
    const { root } = ssrPage(<MenuStaffPage {...props} />, { path: '/admin/booking/menus/staff', query: `menu_id=${w.menu}` });
    const h = headings(root);
    expect(h.h1).toEqual(['スタッフ割当']);
    expect(headingOrderOk(h.levels)).toBe(true);
    expect(root.querySelectorAll('input[type=checkbox]')).toHaveLength(2);
    expect(root.querySelectorAll('input[type=number]')).toHaveLength(4);
    expect(root.textContent).toContain('保存する');
  });

  it('メニューが開けないときは、理由の文を出して入力欄を出さない', async () => {
    const w = await world();
    const props = await loadProps(page, url(w.foreignMenu), w.opts);
    const { root } = ssrPage(<MenuStaffPage {...props} />);
    expect(headings(root).h1).toHaveLength(1);
    expect(root.querySelectorAll('input')).toHaveLength(0);
    expect(root.textContent).toContain('見つかりません');
  });
});
