// UUID のユーザー（users）。複数アカウントの友だちを1人に束ねる。
import { friends, users } from '@schema';
import { db, desc, eq } from 'void/db';
import { z } from 'zod';
import { ApiError } from '../http';
import { jstNow } from '../time';
import { sqliteErrorIncludes } from '../crm/tag-admin';

export type UserRow = typeof users.$inferSelect;

export function serializeUser(row: UserRow) {
  return {
    id: row.id,
    email: row.email,
    phone: row.phone,
    externalId: row.externalId,
    displayName: row.displayName,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** 文字列か null。文字列でも null でもない値は「送られなかった」とみなす */
const nullableString = z.unknown().optional().transform((v) => (typeof v === 'string' || v === null ? v : undefined));

export const userBody = z.object(
  {
    email: nullableString,
    phone: nullableString,
    externalId: nullableString,
    displayName: nullableString,
  },
  { error: 'Invalid JSON body' },
);
export type UserInput = z.infer<typeof userBody>;

export async function listUsers(): Promise<UserRow[]> {
  return db.select().from(users).orderBy(desc(users.createdAt));
}

export async function getUser(id: string): Promise<UserRow | null> {
  const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return row ?? null;
}

export async function requireUser(id: string): Promise<UserRow> {
  const user = await getUser(id);
  if (!user) throw new ApiError(404, 'User not found');
  return user;
}

export async function createUser(input: UserInput): Promise<UserRow> {
  const now = jstNow();
  const [row] = await db
    .insert(users)
    .values({
      id: crypto.randomUUID(),
      email: input.email ?? null,
      phone: input.phone ?? null,
      externalId: input.externalId ?? null,
      displayName: input.displayName ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return row!;
}

/** 送られた項目だけを書く。ユーザーが居なければ 404 */
export async function updateUser(id: string, input: UserInput): Promise<UserRow> {
  const set: Partial<typeof users.$inferInsert> = {};
  if (input.email !== undefined) set.email = input.email;
  if (input.phone !== undefined) set.phone = input.phone;
  if (input.externalId !== undefined) set.externalId = input.externalId;
  if (input.displayName !== undefined) set.displayName = input.displayName;
  if (Object.keys(set).length > 0) {
    await db.update(users).set({ ...set, updatedAt: jstNow() }).where(eq(users.id, id));
  }
  return requireUser(id);
}

/**
 * 削除。存在しなくても成功。マイルの行動・台帳は users を CASCADE なしで参照するので、
 * 参照が残っていれば 409（外部キーの誤りを 500 にしない）。
 */
export async function deleteUser(id: string): Promise<void> {
  try {
    await db.delete(users).where(eq(users.id, id));
  } catch (error) {
    if (sqliteErrorIncludes(error, 'FOREIGN KEY constraint')) {
      throw new ApiError(409, 'user is referenced by other records (e.g. mileage)');
    }
    throw error;
  }
}

export const linkBody = z.object(
  { friendId: z.unknown().optional() },
  { error: 'friendId is required' },
);

/** 友だちをユーザーに結ぶ。ユーザーと友だちの存在は確かめない */
export async function linkFriendToUser(userId: string, friendId: unknown): Promise<void> {
  if (typeof friendId !== 'string' || !friendId) throw new ApiError(400, 'friendId is required');
  await db.update(friends).set({ userId, updatedAt: jstNow() }).where(eq(friends.id, friendId));
}

export async function listUserAccounts(userId: string) {
  const rows = await db
    .select({ id: friends.id, lineUserId: friends.lineUserId, displayName: friends.displayName, isFollowing: friends.isFollowing })
    .from(friends)
    .where(eq(friends.userId, userId));
  return rows.map((r) => ({ ...r, isFollowing: Boolean(r.isFollowing) }));
}

export const matchBody = z.object(
  { email: z.unknown().optional(), phone: z.unknown().optional() },
  { error: 'Invalid JSON body' },
);

/** email を先に、無ければ phone で探す。見つからなければ 404 */
export async function matchUser(input: z.infer<typeof matchBody>): Promise<UserRow> {
  let user: UserRow | undefined;
  if (typeof input.email === 'string' && input.email) {
    [user] = await db.select().from(users).where(eq(users.email, input.email)).limit(1);
  }
  if (!user && typeof input.phone === 'string' && input.phone) {
    [user] = await db.select().from(users).where(eq(users.phone, input.phone)).limit(1);
  }
  if (!user) throw new ApiError(404, 'User not found');
  return user;
}
