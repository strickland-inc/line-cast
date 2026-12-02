import { lineAccounts } from '@schema';
import type { Context } from 'hono';
import { db, eq } from 'void/db';
import type { AuthenticatedStaff } from '../auth';
import { currentStaff } from '../auth';

export type ManagedAccount = typeof lineAccounts.$inferSelect;

export async function manageableAccount(_staff: AuthenticatedStaff, accountId: string): Promise<ManagedAccount | null> {
  if (!accountId) return null;
  const [row] = await db.select().from(lineAccounts).where(eq(lineAccounts.id, accountId)).limit(1);
  return row ?? null;
}

export type AccountCheck =
  | { ok: true; accountId: string; account: ManagedAccount }
  | { ok: false; response: Response };

export async function requireManageableAccount(c: Context, missingError: string): Promise<AccountCheck> {
  const accountId = c.req.query('account_id');
  if (!accountId) return { ok: false, response: c.json({ error: missingError }, 400) };
  const account = await manageableAccount(currentStaff(c), accountId);
  if (!account) return { ok: false, response: c.json({ error: 'account_forbidden' }, 403) };
  return { ok: true, accountId, account };
}
