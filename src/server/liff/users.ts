// 友だちを束ねる users（内部の UUID）。`/auth/callback` と `/api/liff/link` が使う最小の読み書きだけを持つ。
// users の管理 API（routes/users.ts）は別の領域。
import { friends, users } from '@schema';
import { db, eq } from 'void/db';
import { jstNow } from '../time';

export async function userExists(id: string): Promise<boolean> {
  const [row] = await db.select({ id: users.id }).from(users).where(eq(users.id, id)).limit(1);
  return !!row;
}

export async function getUserIdByEmail(email: string): Promise<string | null> {
  const [row] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  return row?.id ?? null;
}

export async function createUser(input: { email: string | null; displayName: string | null }): Promise<string> {
  const id = crypto.randomUUID();
  const now = jstNow();
  await db.insert(users).values({ id, email: input.email, displayName: input.displayName, createdAt: now, updatedAt: now });
  return id;
}

export async function linkFriendToUser(friendId: string, userId: string): Promise<void> {
  await db.update(friends).set({ userId, updatedAt: jstNow() }).where(eq(friends.id, friendId));
}
