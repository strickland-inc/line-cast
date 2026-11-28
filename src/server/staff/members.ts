// スタッフ（staff_members）の読み書き。
// API キーは staff_members.api_key に平文で持ち、cookie `lh_admin_session` の値にもなる（auth/session.ts）。
import { staffMembers } from '@schema';
import { and, asc, count, db, eq } from 'void/db';
import type { AuthenticatedStaff, Role } from '../auth/types';
import { ENV_OWNER } from '../auth/types';
import { ApiError } from '../http';
import { jstNow } from '../time';

export type StaffMemberRow = typeof staffMembers.$inferSelect;

export const STAFF_ROLES = ['owner', 'admin', 'staff'] as const satisfies readonly Role[];

export const STAFF_NOT_FOUND = 'Staff member not found';
export const LAST_OWNER_MESSAGE = 'オーナーは最低1人必要です';

/** 応答の形。apiKey は既定で `lh_****<末尾4字>` に伏せる */
export interface SerializedStaff {
  id: string;
  name: string;
  email: string | null;
  role: Role;
  apiKey: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export function maskApiKey(key: string): string {
  return `lh_****${key.slice(-4)}`;
}

export function serializeStaff(row: StaffMemberRow, masked = true): SerializedStaff {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    apiKey: masked ? maskApiKey(row.apiKey) : row.apiKey,
    isActive: Boolean(row.isActive),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** `lh_` + 16 バイトの16進 */
export function generateApiKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return `lh_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export async function listStaffMembers(): Promise<StaffMemberRow[]> {
  return db.select().from(staffMembers).orderBy(asc(staffMembers.createdAt));
}

export async function getStaffMember(id: string): Promise<StaffMemberRow | null> {
  const [row] = await db.select().from(staffMembers).where(eq(staffMembers.id, id)).limit(1);
  return row ?? null;
}

/** `GET /api/staff/me` の中身。env の API キーで入った owner は DB に行が無い */
export async function getMe(current: AuthenticatedStaff): Promise<{ id: string; name: string; role: Role; email: string | null }> {
  if (current.id === ENV_OWNER.id) return { id: ENV_OWNER.id, name: ENV_OWNER.name, role: 'owner', email: null };
  const member = await getStaffMember(current.id);
  if (!member) throw new ApiError(404, STAFF_NOT_FOUND);
  return { id: member.id, name: member.name, role: member.role, email: member.email };
}

async function countActiveOwners(): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(staffMembers)
    .where(and(eq(staffMembers.role, 'owner'), eq(staffMembers.isActive, 1)));
  return row?.n ?? 0;
}

export async function createStaffMember(input: { name: string; email?: string | null; role: Role }): Promise<StaffMemberRow> {
  const now = jstNow();
  const [row] = await db
    .insert(staffMembers)
    .values({
      id: crypto.randomUUID(),
      name: input.name,
      email: input.email ?? null,
      role: input.role,
      apiKey: generateApiKey(),
      isActive: 1,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return row!;
}

export interface UpdateStaffInput {
  name?: string;
  email?: string | null;
  role?: Role;
  isActive?: boolean;
}

/** 最後の有効な owner を降格・無効化しようとしたら 400 */
export async function updateStaffMember(id: string, input: UpdateStaffInput): Promise<StaffMemberRow> {
  const target = await getStaffMember(id);
  if (!target) throw new ApiError(404, STAFF_NOT_FOUND);
  if (target.role === 'owner' && target.isActive === 1) {
    const losesOwner = (input.role !== undefined && input.role !== 'owner') || input.isActive === false;
    if (losesOwner && (await countActiveOwners()) <= 1) throw new ApiError(400, LAST_OWNER_MESSAGE);
  }

  const values: Partial<typeof staffMembers.$inferInsert> = { updatedAt: jstNow() };
  if (input.name !== undefined) values.name = input.name;
  if (input.email !== undefined) values.email = input.email ?? null;
  if (input.role !== undefined) values.role = input.role;
  if (input.isActive !== undefined) values.isActive = input.isActive ? 1 : 0;

  const [row] = await db.update(staffMembers).set(values).where(eq(staffMembers.id, id)).returning();
  if (!row) throw new ApiError(404, STAFF_NOT_FOUND);
  return row;
}

/** 物理削除。自分自身と、最後の有効な owner は消せない */
export async function deleteStaffMember(id: string, current: AuthenticatedStaff): Promise<void> {
  if (id === current.id) throw new ApiError(400, '自分自身は削除できません');
  const target = await getStaffMember(id);
  if (!target) throw new ApiError(404, STAFF_NOT_FOUND);
  if (target.role === 'owner' && target.isActive === 1 && (await countActiveOwners()) <= 1) {
    throw new ApiError(400, LAST_OWNER_MESSAGE);
  }
  await db.delete(staffMembers).where(eq(staffMembers.id, id));
}

/** API キーを作り直す。古いキーで張った cookie はこの時点で無効になる */
export async function regenerateStaffApiKey(id: string): Promise<string> {
  const apiKey = generateApiKey();
  const [row] = await db
    .update(staffMembers)
    .set({ apiKey, updatedAt: jstNow() })
    .where(eq(staffMembers.id, id))
    .returning({ id: staffMembers.id });
  if (!row) throw new ApiError(404, STAFF_NOT_FOUND);
  return apiKey;
}
