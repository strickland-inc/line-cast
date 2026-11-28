// /admin/reminders の loader と action（認証、選択中のアカウント、入力の誤り、作成が一覧に出ること）と、一覧の表示。
import '../happy';
import { reminderSteps, reminders } from '@schema';
import { eq } from 'void/db';
import { describe, expect, it } from 'vite-plus/test';
import * as page from '../../../pages/admin/reminders/index.server';
import RemindersPage from '../../../pages/admin/reminders/index';
import { formatOffset, joinOffset, splitOffset } from '../../../src/ui/delivery/reminders/offset';
import { createLineAccount, createStaff, testDb } from '../../helpers';
import { act } from 'react';
import { mount, ssr } from '../dom';
import { callPage, loadProps } from './page-app';

const now = '2026-11-26T10:00:00.000+09:00';

describe('offset', () => {
  it('「1日前」「2時間後」「基準時刻」と書く', () => {
    expect(formatOffset(-1440)).toBe('1日前');
    expect(formatOffset(120)).toBe('2時間後');
    expect(formatOffset(0)).toBe('基準時刻');
    expect(formatOffset(-90)).toBe('1時間30分前');
  });
  it('日、時間、分と分の整数を行き来する', () => {
    expect(splitOffset(-60)).toEqual({ days: 0, hours: 1, minutes: 0, direction: 'before' });
    expect(joinOffset({ days: 1, hours: 2, minutes: 3, direction: 'after' })).toBe(1563);
    expect(joinOffset({ days: 0, hours: 1, minutes: 0, direction: 'before' })).toBe(-60);
  });
});

describe('/admin/reminders loader', () => {
  it('未ログインは /admin/login へ転送する', async () => {
    expect((await callPage(page, 'GET', '/admin/reminders')).status).toBe(302);
  });

  it('viewer.canManage は owner・admin だけ true', async () => {
    for (const [role, canManage] of [['owner', true], ['admin', true], ['staff', false]] as const) {
      const staff = await createStaff({ role });
      expect((await loadProps(page, '/admin/reminders', { apiKey: staff.apiKey })).viewer).toEqual({ role, canManage });
    }
  });

  it('選択中のアカウントの行だけを、ステップを offset の順にして返す', async () => {
    const a1 = await createLineAccount();
    const a2 = await createLineAccount();
    await testDb().insert(reminders).values([
      { id: 'r1', name: '予約前', lineAccountId: a1.id, createdAt: now, updatedAt: now },
      { id: 'r2', name: '別アカウント', lineAccountId: a2.id, createdAt: now, updatedAt: now },
      { id: 'r3', name: 'アカウント無し', lineAccountId: null, createdAt: now, updatedAt: now },
    ]);
    await testDb().insert(reminderSteps).values([
      { id: 's1', reminderId: 'r1', offsetMinutes: 60, messageType: 'text', messageContent: 'あと', createdAt: now },
      { id: 's2', reminderId: 'r1', offsetMinutes: -1440, messageType: 'text', messageContent: 'まえ', createdAt: now },
    ]);
    const staff = await createStaff({ role: 'staff' });
    const props = await loadProps(page, '/admin/reminders', { apiKey: staff.apiKey, accountId: a1.id });
    expect(props.reminders.map((r: { name: string }) => r.name)).toEqual(['予約前']);
    expect(props.reminders[0].steps.map((s: { offsetMinutes: number }) => s.offsetMinutes)).toEqual([-1440, 60]);
  });
});

describe('/admin/reminders actions', () => {
  it('作成すると選択中のアカウントの line_account_id が入り、一覧に出る', async () => {
    const a1 = await createLineAccount();
    const staff = await createStaff({ role: 'admin' });
    const opts = { apiKey: staff.apiKey, accountId: a1.id };
    const res = await callPage(page, 'POST', '/admin/reminders?create', { ...opts, json: { name: ' 前日の案内 ', description: '説明' } });
    expect(res.status).toBe(200);
    const [row] = await testDb().select().from(reminders);
    expect(row).toMatchObject({ name: '前日の案内', description: '説明', lineAccountId: a1.id });
    const props = await loadProps(page, '/admin/reminders', opts);
    expect(props.reminders).toHaveLength(1);
  });

  it('staff は閲覧だけ。作成・切り替え・削除・ステップの追加と削除は 403 で何も変えない', async () => {
    const { opts } = await seedOne();
    await testDb().insert(reminderSteps).values({ id: 's1', reminderId: 'r1', offsetMinutes: 0, messageType: 'text', messageContent: 'x', createdAt: now });
    const staff = await createStaff({ role: 'staff' });
    const as = { apiKey: staff.apiKey, accountId: opts.accountId };
    const post = (name: string, json: unknown) => callPage(page, 'POST', `/admin/reminders?${name}`, { ...as, json });
    expect((await post('create', { name: '新規' })).status).toBe(403);
    expect((await post('toggle', { id: 'r1', isActive: false })).status).toBe(403);
    expect((await post('addStep', { reminderId: 'r1', offsetMinutes: -60, messageType: 'text', messageContent: 'a' })).status).toBe(403);
    expect((await post('deleteStep', { reminderId: 'r1', stepId: 's1' })).status).toBe(403);
    expect((await post('delete', { id: 'r1' })).status).toBe(403);
    expect((await post('uploadImage', {})).status).toBe(403);
    expect(await testDb().select().from(reminders)).toEqual([expect.objectContaining({ id: 'r1', isActive: 1 })]);
    expect(await testDb().select().from(reminderSteps)).toHaveLength(1);
    expect((await loadProps(page, '/admin/reminders', as)).viewer).toEqual({ role: 'staff', canManage: false });
  });

  it('名前が空、アカウント未選択は日本語の 400', async () => {
    const a1 = await createLineAccount();
    const staff = await createStaff({ role: 'admin' });
    const empty = await callPage(page, 'POST', '/admin/reminders?create', { apiKey: staff.apiKey, accountId: a1.id, json: { name: ' ' } });
    expect(empty.status).toBe(400);
    expect(empty.json().error).toBe('リマインダー名を入力してください。');
    const none = await callPage(page, 'POST', '/admin/reminders?create', { apiKey: staff.apiKey, json: { name: 'x' } });
    expect(none.status).toBe(400);
    expect(none.json().error).toMatch(/アカウントが選ばれていません/);
  });

  async function seedOne() {
    const a1 = await createLineAccount();
    await testDb().insert(reminders).values({ id: 'r1', name: '予約前', lineAccountId: a1.id, createdAt: now, updatedAt: now });
    const staff = await createStaff({ role: 'admin' });
    return { opts: { apiKey: staff.apiKey, accountId: a1.id } };
  }

  it('ステップを足して消す。入力の誤りは 400', async () => {
    const { opts } = await seedOne();
    const add = (json: unknown) => callPage(page, 'POST', '/admin/reminders?addStep', { ...opts, json });
    expect((await add({ reminderId: 'r1', offsetMinutes: -60, messageType: 'text', messageContent: '1時間前です' })).status).toBe(200);
    const [step] = await testDb().select().from(reminderSteps);
    expect(step).toMatchObject({ reminderId: 'r1', offsetMinutes: -60, messageType: 'text' });

    expect((await add({ reminderId: 'r1', offsetMinutes: 1.5, messageType: 'text', messageContent: 'a' })).status).toBe(400);
    expect((await add({ reminderId: 'r1', offsetMinutes: 999999999, messageType: 'text', messageContent: 'a' })).json().error).toMatch(/365 日/);
    expect((await add({ reminderId: 'r1', offsetMinutes: 0, messageType: 'carousel', messageContent: 'a' })).status).toBe(400);
    expect((await add({ reminderId: 'r1', offsetMinutes: 0, messageType: 'flex', messageContent: '{oops' })).json().error).toMatch(/JSON が不正/);
    expect(await testDb().select().from(reminderSteps)).toHaveLength(1);

    const del = await callPage(page, 'POST', '/admin/reminders?deleteStep', { ...opts, json: { reminderId: 'r1', stepId: step!.id } });
    expect(del.status).toBe(200);
    expect(await testDb().select().from(reminderSteps)).toHaveLength(0);
  });

  it('別のアカウントのリマインダーは変更できない', async () => {
    const { opts } = await seedOne();
    const other = await createLineAccount();
    const res = await callPage(page, 'POST', '/admin/reminders?toggle', { apiKey: opts.apiKey, accountId: other.id, json: { id: 'r1', isActive: false } });
    expect(res.status).toBe(403);
    expect((await testDb().select().from(reminders).where(eq(reminders.id, 'r1')))[0]!.isActive).toBe(1);
  });

  it('有効の切り替えと削除（ステップも消える）', async () => {
    const { opts } = await seedOne();
    await testDb().insert(reminderSteps).values({ id: 's1', reminderId: 'r1', offsetMinutes: 0, messageType: 'text', messageContent: 'x', createdAt: now });
    expect((await callPage(page, 'POST', '/admin/reminders?toggle', { ...opts, json: { id: 'r1', isActive: false } })).status).toBe(200);
    expect((await testDb().select().from(reminders))[0]!.isActive).toBe(0);
    expect((await callPage(page, 'POST', '/admin/reminders?delete', { ...opts, json: { id: 'r1' } })).status).toBe(200);
    expect(await testDb().select().from(reminders)).toHaveLength(0);
    expect(await testDb().select().from(reminderSteps)).toHaveLength(0);
  });

  it('存在しないリマインダーは 404 と日本語の文', async () => {
    const { opts } = await seedOne();
    const res = await callPage(page, 'POST', '/admin/reminders?delete', { ...opts, json: { id: 'nope' } });
    expect(res.status).toBe(404);
    expect(res.json().error).toMatch(/見つかりませんでした/);
  });
});

const buttonLabels = (root: Element) => [...root.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim());
const WRITE_BUTTONS = ['新規リマインダー', 'ステップを追加', '削除'];

describe('RemindersPage', () => {
  const viewer = { role: 'staff' as const, canManage: false };
  const reminder = {
    id: 'r1', name: '予約前', description: '前日に送る', isActive: true, createdAt: now, updatedAt: now,
    steps: [{ id: 's1', reminderId: 'r1', offsetMinutes: -1440, messageType: 'text', messageContent: '1行目\n2行目\n3行目\n4行目', createdAt: now }],
  };

  it('h1 は1つ。行の開閉ボタンは aria-expanded を持ち、閉じている間はステップを出さない', () => {
    const root = ssr(<RemindersPage viewer={viewer} accountId="a1" account={{ id: 'a1', name: 'デモ' }} reminders={[reminder]} />);
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    const button = root.querySelector('button[aria-expanded]')!;
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(root.textContent).toContain('前日に送る');
    expect(root.textContent).not.toContain('1日前');
  });

  it('権限の無い人には「閲覧のみ」を出し、作成・追加・削除のボタンを出さない', () => {
    const m = mount(<RemindersPage viewer={viewer} accountId="a1" account={{ id: 'a1', name: 'デモ' }} reminders={[reminder]} />);
    act(() => (m.container.querySelector('button[aria-expanded]') as HTMLButtonElement).click());
    expect(m.container.textContent).toContain('閲覧のみ');
    expect(m.container.textContent).toContain('1日前');
    expect(buttonLabels(m.container).filter((t) => WRITE_BUTTONS.includes(t))).toEqual([]);
    expect(m.container.querySelector('[role="switch"], input[type="checkbox"]')).toBeNull();
    m.unmount();
  });

  it('owner・admin には作成・追加・削除のボタンを出す', () => {
    const manager = { role: 'admin' as const, canManage: true };
    const m = mount(<RemindersPage viewer={manager} accountId="a1" account={{ id: 'a1', name: 'デモ' }} reminders={[reminder]} />);
    act(() => (m.container.querySelector('button[aria-expanded]') as HTMLButtonElement).click());
    expect(m.container.textContent).not.toContain('閲覧のみ');
    expect(buttonLabels(m.container)).toEqual(expect.arrayContaining(WRITE_BUTTONS));
    m.unmount();
  });

  it('空のときは案内を出す', () => {
    const root = ssr(<RemindersPage viewer={viewer} accountId="a1" account={{ id: 'a1', name: 'デモ' }} reminders={[]} />);
    expect(root.textContent).toContain('リマインダーがありません');
  });

  it('開くと、ステップが早い順に「1日前」の書き方と先頭3行で出る', () => {
    const m = mount(<RemindersPage viewer={viewer} accountId="a1" account={{ id: 'a1', name: 'デモ' }} reminders={[reminder]} />);
    const button = m.container.querySelector('button[aria-expanded]') as HTMLButtonElement;
    act(() => button.click());
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(m.container.querySelector(`#${button.getAttribute('aria-controls')}`)).not.toBeNull();
    expect(m.container.textContent).toContain('1日前');
    expect(m.container.textContent).toContain('3行目');
    expect(m.container.textContent).not.toContain('4行目');
    m.unmount();
  });
});
