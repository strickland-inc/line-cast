// オペレーター（chats.operator_id の参照先。staff_members とは別の表）。`/api/operators`。
import { operators } from '@schema';
import { db, desc, eq } from 'void/db';
import { z } from 'zod';
import { jstNow } from '../time';

export type OperatorRow = typeof operators.$inferSelect;

const REQUIRED = 'name and email are required';

export const createOperatorBody = z.object(
  {
    name: z.string({ error: REQUIRED }).min(1, { error: REQUIRED }),
    email: z.string({ error: REQUIRED }).min(1, { error: REQUIRED }),
    role: z.enum(['admin', 'operator'], { error: "role must be 'admin' or 'operator'" }).optional(),
  },
  { error: REQUIRED },
);

export const updateOperatorBody = z.object(
  {
    name: z.string({ error: 'name must be a string' }).optional(),
    email: z.string({ error: 'email must be a string' }).optional(),
    role: z.enum(['admin', 'operator'], { error: "role must be 'admin' or 'operator'" }).optional(),
    isActive: z.boolean({ error: 'isActive must be a boolean' }).optional(),
  },
  { error: 'Invalid body' },
);

export function serializeOperator(row: OperatorRow) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    isActive: Boolean(row.isActive),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listOperators(): Promise<OperatorRow[]> {
  return db.select().from(operators).orderBy(desc(operators.createdAt));
}

export async function getOperator(id: string): Promise<OperatorRow | null> {
  const [row] = await db.select().from(operators).where(eq(operators.id, id)).limit(1);
  return row ?? null;
}

export async function createOperator(input: z.infer<typeof createOperatorBody>): Promise<OperatorRow> {
  const now = jstNow();
  const [row] = await db
    .insert(operators)
    .values({ id: crypto.randomUUID(), name: input.name, email: input.email, role: input.role ?? 'operator', createdAt: now, updatedAt: now })
    .returning();
  return row!;
}

/** 送られた項目だけを書く。行が無ければ null */
export async function updateOperator(id: string, input: z.infer<typeof updateOperatorBody>): Promise<OperatorRow | null> {
  const set: Partial<typeof operators.$inferInsert> = {};
  if (input.name !== undefined) set.name = input.name;
  if (input.email !== undefined) set.email = input.email;
  if (input.role !== undefined) set.role = input.role;
  if (input.isActive !== undefined) set.isActive = input.isActive ? 1 : 0;
  if (Object.keys(set).length > 0) {
    await db.update(operators).set({ ...set, updatedAt: jstNow() }).where(eq(operators.id, id));
  }
  return getOperator(id);
}

/** 無くても成功 */
export async function deleteOperator(id: string): Promise<void> {
  await db.delete(operators).where(eq(operators.id, id));
}
