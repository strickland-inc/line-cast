// テストのデータを作る。足りない項目はテスト用の値で埋める。
import { friends, lineAccounts, staffMembers } from '@schema';
import { testDb } from './db';

let seq = 0;
const next = () => ++seq;

export type StaffRow = typeof staffMembers.$inferSelect;
export type LineAccountRow = typeof lineAccounts.$inferSelect;
export type FriendRow = typeof friends.$inferSelect;

/** スタッフ。apiKey は `lh_` + 連番（line-harness-oss の形） */
export async function createStaff(values: Partial<typeof staffMembers.$inferInsert> = {}): Promise<StaffRow> {
  const n = next();
  const [row] = await testDb()
    .insert(staffMembers)
    .values({
      id: crypto.randomUUID(),
      name: `Staff ${n}`,
      email: `staff${n}@example.test`,
      role: 'staff',
      apiKey: `lh_test${String(n).padStart(28, '0')}`,
      ...values,
    })
    .returning();
  return row!;
}

/** LINE アカウント。トークンとシークレットは作り物 */
export async function createLineAccount(values: Partial<typeof lineAccounts.$inferInsert> = {}): Promise<LineAccountRow> {
  const n = next();
  const [row] = await testDb()
    .insert(lineAccounts)
    .values({
      id: crypto.randomUUID(),
      channelId: `200000${String(n).padStart(4, '0')}`,
      name: `Account ${n}`,
      channelAccessToken: `test-account-token-${n}`,
      channelSecret: `test-account-secret-${n}`,
      ...values,
    })
    .returning();
  return row!;
}

/** 友だち。lineUserId は `U` + 32 桁の16進（LINE の形） */
export async function createFriend(values: Partial<typeof friends.$inferInsert> = {}): Promise<FriendRow> {
  const n = next();
  const [row] = await testDb()
    .insert(friends)
    .values({
      id: crypto.randomUUID(),
      lineUserId: `U${n.toString(16).padStart(32, '0')}`,
      displayName: `Friend ${n}`,
      ...values,
    })
    .returning();
  return row!;
}
