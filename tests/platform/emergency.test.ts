import { autoReplies, automations, broadcasts, reminders, scenarios } from '@schema';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { createLineAccount, testD1, testDb } from '../helpers';
import { emergencyStop } from '../../src/server/platform/emergency';

const OWNER = { id: 'o', name: 'Owner', role: 'owner' as const };
const ADMIN = { id: 'a', name: 'Admin', role: 'admin' as const };

async function seed(lineAccountId: string | null) {
  const id = () => crypto.randomUUID();
  const db = testDb();
  const ids = { scheduled: id(), sending: id(), draft: id(), scenario: id(), automation: id(), autoReply: id(), reminder: id() };
  await db.insert(broadcasts).values([
    { id: ids.scheduled, title: 's', messageType: 'text', messageContent: 'x', status: 'scheduled', scheduledAt: '2026-12-01T10:00:00.000+09:00', lineAccountId },
    { id: ids.sending, title: 's', messageType: 'text', messageContent: 'x', status: 'sending', lineAccountId },
    { id: ids.draft, title: 's', messageType: 'text', messageContent: 'x', status: 'draft', lineAccountId },
  ]);
  await db.insert(scenarios).values({ id: ids.scenario, name: 's', triggerType: 'manual', lineAccountId });
  await db.insert(automations).values({ id: ids.automation, name: 'a', eventType: 'friend_add', lineAccountId });
  await db.insert(autoReplies).values({ id: ids.autoReply, keyword: 'k', responseContent: 'r', lineAccountId });
  await db.insert(reminders).values({ id: ids.reminder, name: 'r', lineAccountId });
  return ids;
}

async function row<T extends typeof broadcasts | typeof scenarios | typeof automations | typeof autoReplies | typeof reminders>(table: T, id: string) {
  const [r] = await testDb().select().from(table as typeof scenarios).where(eq((table as typeof scenarios).id, id));
  return r as Record<string, unknown>;
}

describe('emergencyStop', () => {
  // baseline が既定の自動返信を1行入れているので、数を合わせるために消す
  beforeEach(async () => {
    await testDb().delete(autoReplies);
  });

  it('予約の一斉配信を下書きに戻し、シナリオ・オートメーション・自動返信・リマインダーを止める', async () => {
    const ids = await seed(null);
    const result = await emergencyStop({ staff: OWNER });
    expect(result.ok).toBe(true);
    expect(result.lineAccountId).toBeNull();
    expect(result.stoppedAt).toMatch(/\+09:00$/);
    for (const category of ['broadcasts', 'scenarios', 'automations', 'autoReplies', 'reminders'] as const) {
      expect(result.results[category]).toEqual({ stopped: 1, failed: 0, errors: [] });
    }
    expect(await row(broadcasts, ids.scheduled)).toMatchObject({ status: 'draft', scheduledAt: null });
    // 送信中は触らない
    expect((await row(broadcasts, ids.sending)).status).toBe('sending');
    expect((await row(scenarios, ids.scenario)).isActive).toBe(0);
    expect((await row(automations, ids.automation)).isActive).toBe(0);
    expect((await row(autoReplies, ids.autoReply)).isActive).toBe(0);
    expect((await row(reminders, ids.reminder)).isActive).toBe(0);
  });

  it('2回目は止めるものが無いので 0 件で ok', async () => {
    await seed(null);
    await emergencyStop({ staff: ADMIN });
    const again = await emergencyStop({ staff: ADMIN });
    expect(again.ok).toBe(true);
    expect(again.results.scenarios).toEqual({ stopped: 0, failed: 0, errors: [] });
  });

  it('lineAccountId を渡すと、そのアカウントの行だけ止める', async () => {
    const a = await createLineAccount();
    const b = await createLineAccount();
    const mine = await seed(a.id);
    const other = await seed(b.id);
    const result = await emergencyStop({ staff: OWNER, lineAccountId: a.id });
    expect(result.results.scenarios.stopped).toBe(1);
    expect((await row(scenarios, mine.scenario)).isActive).toBe(0);
    expect((await row(scenarios, other.scenario)).isActive).toBe(1);
    expect((await row(broadcasts, other.scheduled)).status).toBe('scheduled');
  });

  it('categories で種類を絞れる', async () => {
    const ids = await seed(null);
    const result = await emergencyStop({ staff: OWNER, categories: ['broadcasts'] });
    expect(result.results.broadcasts.stopped).toBe(1);
    expect(result.results.scenarios.stopped).toBe(0);
    expect((await row(scenarios, ids.scenario)).isActive).toBe(1);
  });

  it('失敗があれば ok=false にして、種類ごとの失敗を返す。ほかの種類は止める', async () => {
    const ids = await seed(null);
    // reminders の更新だけを失敗させる
    testD1().sqlite.exec(
      "CREATE TRIGGER fail_reminders BEFORE UPDATE ON reminders BEGIN SELECT RAISE(ABORT, 'locked'); END;",
    );
    const result = await emergencyStop({ staff: OWNER });
    expect(result.ok).toBe(false);
    expect(result.results.reminders.failed).toBe(1);
    expect(result.results.reminders.stopped).toBe(0);
    expect(result.results.reminders.errors[0]).toContain(ids.reminder);
    expect(result.results.scenarios).toEqual({ stopped: 1, failed: 0, errors: [] });
  });

  it('対象を読めなければ、その種類を失敗にする', async () => {
    testD1().sqlite.exec('DROP TABLE auto_replies');
    const result = await emergencyStop({ staff: OWNER });
    expect(result.ok).toBe(false);
    expect(result.results.autoReplies.failed).toBe(1);
    expect(result.results.autoReplies.errors[0]).toContain('対象を読めませんでした');
  });

  it('staff の役割は 403', async () => {
    await expect(emergencyStop({ staff: { id: 's', name: 'S', role: 'staff' } })).rejects.toMatchObject({ status: 403 });
  });
});
