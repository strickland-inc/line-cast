import { autoReplies, chats, formSubmissions, forms, friendTags, messagesLog, operators, tags } from '@schema';
import { testDb } from '../helpers';

let seq = 0;

export async function makeTag(values: Partial<typeof tags.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(tags)
    .values({ id: crypto.randomUUID(), name: `crm-tag-${++seq}`, ...values })
    .returning();
  return row!;
}

export async function tagFriend(friendId: string, tagId: string) {
  await testDb().insert(friendTags).values({ friendId, tagId });
}

export async function logMessage(values: Partial<typeof messagesLog.$inferInsert> & { friendId: string }) {
  const [row] = await testDb()
    .insert(messagesLog)
    .values({ id: crypto.randomUUID(), direction: 'incoming', messageType: 'text', content: 'hello', source: 'user', ...values })
    .returning();
  return row!;
}

export async function makeChat(values: Partial<typeof chats.$inferInsert> & { friendId: string }) {
  const [row] = await testDb()
    .insert(chats)
    .values({ id: crypto.randomUUID(), ...values })
    .returning();
  return row!;
}

export async function makeOperator(values: Partial<typeof operators.$inferInsert> = {}) {
  const n = ++seq;
  const [row] = await testDb()
    .insert(operators)
    .values({ id: crypto.randomUUID(), name: `Op ${n}`, email: `op${n}@example.test`, ...values })
    .returning();
  return row!;
}

export async function makeAutoReply(values: Partial<typeof autoReplies.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(autoReplies)
    .values({ id: crypto.randomUUID(), keyword: 'メニュー', matchType: 'exact', responseContent: 'menu', ...values })
    .returning();
  return row!;
}

export async function makeFormSubmission(friendId: string, data: Record<string, unknown> = { q: 'a' }) {
  const [form] = await testDb()
    .insert(forms)
    .values({ id: crypto.randomUUID(), name: `Form ${++seq}`, fields: JSON.stringify([{ name: 'q', label: 'Q' }]) })
    .returning();
  const [sub] = await testDb()
    .insert(formSubmissions)
    .values({ id: crypto.randomUUID(), formId: form!.id, friendId, data: JSON.stringify(data), createdAt: jstMinutesAgo(1) })
    .returning();
  return { form: form!, submission: sub! };
}

export function jstMinutesAgo(minutes: number): string {
  const d = new Date(Date.now() - minutes * 60_000 + 9 * 3_600_000);
  return d.toISOString().slice(0, -1) + '+09:00';
}
