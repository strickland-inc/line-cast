// 予約・イベントの管理 API の `?account_id=` を、そのスタッフが扱えるアカウントかで確かめる。query の値をそのまま信じない。
//
// データに「スタッフ × アカウント」の割り当てが無い（staff_members に account の列も対応表も無い）。
// 全スタッフが全アカウントを扱う運用なので、扱えるのは line_accounts にあるアカウントとする。
// 割り当てを足すときはこの関数だけを直す。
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

/**
 * 管理 API の入口で呼ぶ。`missingError` は line-harness-oss の文に合わせる
 * （booking は `missing_account_id`、events は `account_id_required`）。
 * 扱えないアカウントは 403 `{ error: 'account_forbidden' }`。
 */
export async function requireManageableAccount(c: Context, missingError: string): Promise<AccountCheck> {
  const accountId = c.req.query('account_id');
  if (!accountId) return { ok: false, response: c.json({ error: missingError }, 400) };
  const account = await manageableAccount(currentStaff(c), accountId);
  if (!account) return { ok: false, response: c.json({ error: 'account_forbidden' }, 403) };
  return { ok: true, accountId, account };
}
