// /admin/emergency の loader と action（見るのは全員、実行は owner と admin）。
import { autoReplies, broadcasts, reminders, scenarios } from '@schema';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import * as page from '../../../pages/admin/emergency/index.server';
import { createLineAccount, createStaff, testD1, testDb } from '../../helpers';
import { callPage, loadProps } from '../booking/page-app';
import { runAction } from './run-action';

async function seed(lineAccountId: string) {
  const ids = { broadcast: crypto.randomUUID(), scenario: crypto.randomUUID(), reminder: crypto.randomUUID() };
  await testDb()
    .insert(broadcasts)
    .values({ id: ids.broadcast, title: 't', messageType: 'text', messageContent: 'x', status: 'scheduled', scheduledAt: '2026-12-01T10:00:00.000+09:00', lineAccountId });
  await testDb().insert(scenarios).values({ id: ids.scenario, name: 's', triggerType: 'manual', lineAccountId });
  await testDb().insert(reminders).values({ id: ids.reminder, name: 'r', lineAccountId });
  return ids;
}

describe('/admin/emergency', () => {
  beforeEach(async () => {
    await testDb().delete(autoReplies);
  });

  it('未ログインは /admin/login へ。staff は見られるが実行できない', async () => {
    expect((await callPage(page, 'GET', '/admin/emergency')).status).toBe(302);
    const a = await createLineAccount({ name: '本店' });
    const staff = await createStaff({ role: 'staff' });
    const props = await loadProps(page, '/admin/emergency', { apiKey: staff.apiKey, accountId: a.id });
    expect(props).toMatchObject({ canExecute: false, selectedAccount: { id: a.id, name: '本店' } });
    const res = await callPage(page, 'POST', '/admin/emergency?stop', { apiKey: staff.apiKey, json: { scope: 'all', categories: 'broadcasts' } });
    expect(res.status).toBe(403);
  });

  it('全アカウントを止め、種類ごとの件数を返す', async () => {
    const a = await createLineAccount();
    const b = await createLineAccount();
    const ia = await seed(a.id);
    const ib = await seed(b.id);
    const admin = await createStaff({ role: 'admin' });
    const res = await runAction(page.actions.stop, {
      apiKey: admin.apiKey,
      json: { scope: 'all', categories: 'broadcasts,scenarios,automations,autoReplies,reminders' },
    });
    expect(res.status).toBeLessThan(300);
    expect(res.result.kind).toBe('emergency');
    expect(res.result.result.ok).toBe(true);
    expect(res.result.result.lineAccountId).toBeNull();
    expect(res.result.result.results.broadcasts).toEqual({ stopped: 2, failed: 0, errors: [] });
    expect((await testDb().select().from(broadcasts).where(eq(broadcasts.id, ia.broadcast)))[0]!.status).toBe('draft');
    expect((await testDb().select().from(scenarios).where(eq(scenarios.id, ib.scenario)))[0]!.isActive).toBe(0);
  });

  it('選択中のアカウントだけ、選んだ種類だけを止める', async () => {
    const a = await createLineAccount();
    const b = await createLineAccount();
    const ia = await seed(a.id);
    const ib = await seed(b.id);
    const owner = await createStaff({ role: 'owner' });
    const res = await runAction(page.actions.stop, { apiKey: owner.apiKey, accountId: a.id, json: { scope: 'selected', categories: ['scenarios'] } });
    expect(res.result.result.lineAccountId).toBe(a.id);
    expect(res.result.result.results.scenarios.stopped).toBe(1);
    expect(res.result.result.results.broadcasts.stopped).toBe(0);
    expect((await testDb().select().from(scenarios).where(eq(scenarios.id, ia.scenario)))[0]!.isActive).toBe(0);
    expect((await testDb().select().from(scenarios).where(eq(scenarios.id, ib.scenario)))[0]!.isActive).toBe(1);
    expect((await testDb().select().from(broadcasts).where(eq(broadcasts.id, ia.broadcast)))[0]!.status).toBe('scheduled');
  });

  it('一部が失敗したら ok=false と失敗の内容を返す（成功と言わない）', async () => {
    const a = await createLineAccount();
    const ids = await seed(a.id);
    testD1().sqlite.exec("CREATE TRIGGER fail_reminders BEFORE UPDATE ON reminders BEGIN SELECT RAISE(ABORT, 'locked'); END;");
    const owner = await createStaff({ role: 'owner' });
    const res = await runAction(page.actions.stop, { apiKey: owner.apiKey, json: { scope: 'all', categories: 'scenarios,reminders' } });
    expect(res.status).toBeLessThan(300);
    expect(res.result.result.ok).toBe(false);
    expect(res.result.result.results.reminders).toMatchObject({ stopped: 0, failed: 1 });
    expect(res.result.result.results.reminders.errors[0]).toContain(ids.reminder);
    expect(res.result.result.results.scenarios).toEqual({ stopped: 1, failed: 0, errors: [] });
  });

  it('入力の誤り: 種類が空、知らない種類', async () => {
    const owner = await createStaff({ role: 'owner' });
    const empty = await callPage(page, 'POST', '/admin/emergency?stop', { apiKey: owner.apiKey, json: { scope: 'all', categories: '' } });
    expect(empty.status).toBe(400);
    expect(empty.text).toContain('止める種類を1つ以上選んでください');
    const unknown = await callPage(page, 'POST', '/admin/emergency?stop', { apiKey: owner.apiKey, json: { scope: 'all', categories: 'friends' } });
    expect(unknown.status).toBe(400);
  });

  it('選択中のアカウントが無いのに「選択中だけ」は断る', async () => {
    const owner = await createStaff({ role: 'owner' });
    const res = await callPage(page, 'POST', '/admin/emergency?stop', { apiKey: owner.apiKey, accountId: null, json: { scope: 'selected', categories: 'scenarios' } });
    expect(res.status).toBe(400);
    expect(res.json().error).toBe('サイドバーでアカウントを選んでから実行してください');
  });
});
