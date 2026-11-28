// /admin/health の loader と action（見るのは全員、移行は owner と admin）。
import { accountHealthLogs, friends } from '@schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import * as page from '../../../pages/admin/health/index.server';
import { createFriend, createLineAccount, createStaff, lineApi, testDb } from '../../helpers';
import { callPage, loadProps } from '../booking/page-app';
import { runAction } from './run-action';

async function setup() {
  const from = await createLineAccount({ name: '危険な店' });
  const to = await createLineAccount({ name: '移行先の店' });
  await testDb().insert(accountHealthLogs).values({ id: crypto.randomUUID(), lineAccountId: from.id, errorCode: 429, errorCount: 9, checkPeriod: '1h', riskLevel: 'danger' });
  const moved = await createFriend({ lineAccountId: from.id });
  const stays = await createFriend({ lineAccountId: from.id });
  return { from, to, moved, stays };
}

describe('/admin/health', () => {
  it('未ログインは /admin/login へ', async () => {
    expect((await callPage(page, 'GET', '/admin/health')).status).toBe(302);
  });

  it('アカウントごとのリスクとログ、移行履歴を出す。staff は canMigrate が false', async () => {
    const { from, to } = await setup();
    const staff = await createStaff({ role: 'staff' });
    const props = await loadProps(page, '/admin/health', { apiKey: staff.apiKey });
    expect(props.loadError).toBe(false);
    const danger = props.accounts.find((a: { id: string }) => a.id === from.id);
    expect(danger).toMatchObject({ name: '危険な店', riskLevel: 'danger', logs: [{ errorCode: 429, errorCount: 9 }] });
    expect(props.accounts.find((a: { id: string }) => a.id === to.id)).toMatchObject({ riskLevel: 'normal', logs: [] });
    expect(props.migrations).toEqual([]);
    expect(props.canMigrate).toBe(false);
  });

  it('staff の移行は 403', async () => {
    const { from, to } = await setup();
    const staff = await createStaff({ role: 'staff' });
    const res = await callPage(page, 'POST', '/admin/health?migrate', { apiKey: staff.apiKey, json: { fromAccountId: from.id, toAccountId: to.id } });
    expect(res.status).toBe(403);
  });

  it('移行は友だちを本当に付け替え、結果（completed と人数）を返す', async () => {
    const { from, to, moved, stays } = await setup();
    lineApi.on('GET', '/v2/bot/followers/ids', { json: { userIds: [moved.lineUserId] } });
    const admin = await createStaff({ role: 'admin' });
    const res = await runAction(page.actions.migrate, { apiKey: admin.apiKey, json: { fromAccountId: from.id, toAccountId: to.id } });
    expect(res.status).toBeLessThan(300);
    expect(res.result).toMatchObject({ kind: 'migration', migration: { status: 'completed', migratedCount: 1, totalCount: 2 } });
    expect((await testDb().select().from(friends).where(eq(friends.id, moved.id)))[0]!.lineAccountId).toBe(to.id);
    expect((await testDb().select().from(friends).where(eq(friends.id, stays.id)))[0]!.lineAccountId).toBe(from.id);
    const props = await loadProps(page, '/admin/health', { apiKey: admin.apiKey });
    expect(props.migrations).toHaveLength(1);
  });

  it('LINE の確認に失敗したら failed を返し、誰も動かさない', async () => {
    const { from, to, moved } = await setup();
    lineApi.on('GET', '/v2/bot/followers/ids', { status: 500, json: { message: 'error' } });
    const owner = await createStaff({ role: 'owner' });
    const res = await runAction(page.actions.migrate, { apiKey: owner.apiKey, json: { fromAccountId: from.id, toAccountId: to.id } });
    expect(res.result.migration).toMatchObject({ status: 'failed', migratedCount: 0 });
    expect((await testDb().select().from(friends).where(eq(friends.id, moved.id)))[0]!.lineAccountId).toBe(from.id);
  });

  it('入力の誤りと、無効な移行先は日本語の文', async () => {
    const { from } = await setup();
    const owner = await createStaff({ role: 'owner' });
    const missing = await callPage(page, 'POST', '/admin/health?migrate', { apiKey: owner.apiKey, json: { fromAccountId: from.id, toAccountId: '' } });
    expect(missing.status).toBe(400);
    expect(missing.text).toContain('移行先のアカウントを選んでください');
    const inactive = await createLineAccount({ isActive: 0 });
    const res = await callPage(page, 'POST', '/admin/health?migrate', { apiKey: owner.apiKey, json: { fromAccountId: from.id, toAccountId: inactive.id } });
    expect(res.status).toBe(400);
    expect(res.json().error).toBe('移行先には、有効でトークンが設定されたアカウントを選んでください');
    const same = await callPage(page, 'POST', '/admin/health?migrate', { apiKey: owner.apiKey, json: { fromAccountId: from.id, toAccountId: from.id } });
    expect(same.json().error).toBe('移行先には、移行元と別のアカウントを選んでください');
  });
});
