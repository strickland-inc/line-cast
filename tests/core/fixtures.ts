// tests/core の共通のデータ作り。tests/helpers の factories に無いもの（タグ、シナリオ、ステップ、テンプレート）。
import { friendScenarios, messagesLog, scenarioSteps, scenarios, tags, templates } from '@schema';
import { asc, eq } from 'void/db';
import { createJobContext, type JobContext } from '../../src/server/jobs/context';
import { testDb } from '../helpers';

let seq = 0;

export async function createTag(values: Partial<typeof tags.$inferInsert> = {}) {
  const n = ++seq;
  const [row] = await testDb()
    .insert(tags)
    .values({ id: crypto.randomUUID(), name: `Tag ${n}`, ...values })
    .returning();
  return row!;
}

export async function createScenario(values: Partial<typeof scenarios.$inferInsert> = {}) {
  const n = ++seq;
  const [row] = await testDb()
    .insert(scenarios)
    .values({ id: crypto.randomUUID(), name: `Scenario ${n}`, triggerType: 'manual', ...values })
    .returning();
  return row!;
}

export async function createStep(scenarioId: string, values: Partial<typeof scenarioSteps.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(scenarioSteps)
    .values({
      id: crypto.randomUUID(),
      scenarioId,
      stepOrder: 0,
      delayMinutes: 0,
      messageType: 'text',
      messageContent: 'hello',
      ...values,
    })
    .returning();
  return row!;
}

export async function createTemplate(values: Partial<typeof templates.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(templates)
    .values({ id: crypto.randomUUID(), name: 'tpl', messageType: 'text', messageContent: 'from template', ...values })
    .returning();
  return row!;
}

export async function enrollmentsOf(friendId: string) {
  return testDb().select().from(friendScenarios).where(eq(friendScenarios.friendId, friendId));
}

export async function getEnrollment(id: string) {
  const [row] = await testDb().select().from(friendScenarios).where(eq(friendScenarios.id, id));
  return row!;
}

export async function outgoingLogs(friendId?: string) {
  const rows = await testDb().select().from(messagesLog).orderBy(asc(messagesLog.createdAt));
  return rows.filter((r) => r.direction === 'outgoing' && (!friendId || r.friendId === friendId));
}

/** 待たないジョブの文脈 */
export async function jobContext(now: Date = new Date()): Promise<JobContext> {
  const logged: unknown[] = [];
  const logger = {
    info: (...args: unknown[]) => void logged.push(args),
    warn: (...args: unknown[]) => void logged.push(args),
    error: (...args: unknown[]) => void logged.push(args),
  };
  return createJobContext({ now, logger, sleep: async () => {} });
}
