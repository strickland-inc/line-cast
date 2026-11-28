// タグ・運用 API・ユーザー・テンプレート・通知のテストのデータ作り。
import { autoReplies, automations, broadcasts, friendTags, messagesLog, scenarioSteps, scenarios, tags, templates } from '@schema';
import { createStaff, testDb } from '../helpers';

let seq = 0;

export const OWNER_ADMIN_ONLY = { success: false, error: 'この操作にはowner権限が必要です' };
export const UNAUTHORIZED = { success: false, error: 'Unauthorized' };

/** 役割ごとのスタッフの API キー */
export async function keys() {
  const [owner, admin, staff] = await Promise.all([
    createStaff({ role: 'owner' }),
    createStaff({ role: 'admin' }),
    createStaff({ role: 'staff' }),
  ]);
  return { owner: owner.apiKey, admin: admin.apiKey, staff: staff.apiKey };
}

export async function makeTag(values: Partial<typeof tags.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(tags)
    .values({ id: crypto.randomUUID(), name: `ops-tag-${++seq}`, ...values })
    .returning();
  return row!;
}

export async function tagFriend(friendId: string, tagId: string, assignedAt = '2026-01-01T00:00:00.000+09:00') {
  await testDb().insert(friendTags).values({ friendId, tagId, assignedAt });
}

export async function logMessage(values: Partial<typeof messagesLog.$inferInsert> & { friendId: string }) {
  const [row] = await testDb()
    .insert(messagesLog)
    .values({ id: crypto.randomUUID(), direction: 'outgoing', messageType: 'text', content: 'hello', ...values })
    .returning();
  return row!;
}

export async function makeBroadcast(values: Partial<typeof broadcasts.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(broadcasts)
    .values({ id: crypto.randomUUID(), title: 'b', messageType: 'text', messageContent: 'x', status: 'sending', ...values })
    .returning();
  return row!;
}

export async function makeTemplate(values: Partial<typeof templates.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(templates)
    .values({ id: crypto.randomUUID(), name: `tpl-${++seq}`, messageType: 'text', messageContent: 'body', ...values })
    .returning();
  return row!;
}

export async function makeAutoReply(values: Partial<typeof autoReplies.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(autoReplies)
    .values({ id: crypto.randomUUID(), keyword: `kw${++seq}`, responseContent: 'r', ...values })
    .returning();
  return row!;
}

export async function makeAutomation(values: Partial<typeof automations.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(automations)
    .values({ id: crypto.randomUUID(), name: `auto-${++seq}`, eventType: 'message_received', ...values })
    .returning();
  return row!;
}

export async function makeScenarioStep(templateId: string, stepOrder = 1) {
  const [scenario] = await testDb()
    .insert(scenarios)
    .values({ id: crypto.randomUUID(), name: `sc-${++seq}`, triggerType: 'manual' })
    .returning();
  const [step] = await testDb()
    .insert(scenarioSteps)
    .values({ id: crypto.randomUUID(), scenarioId: scenario!.id, stepOrder, delayMinutes: 0, messageType: 'text', messageContent: 'x', templateId })
    .returning();
  return { scenario: scenario!, step: step! };
}

/** LINE のプロフィール画像の URL（同じ token なら同一人物とみなされる） */
export function pictureUrl(token: string, cdn: 'sprofile' | 'profile' = 'sprofile'): string {
  const host = cdn === 'sprofile' ? 'https://sprofile.line-scdn.net/' : 'https://profile.line-scdn.net/';
  // ホストの後ろの 10 字（チャネルごとに違う部分）を飛ばした所から 80 字が token
  return `${host}0h${'x'.repeat(8)}${token.padEnd(80, '0')}/suffix`;
}
