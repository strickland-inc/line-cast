import { db, sql } from 'void/db';
import { serializeSubmission } from './repo';

export type SubmissionScope = 'account' | 'all';

export async function listFormSubmissionsForAccount(formId: string, accountId: string | null) {
  const rows = await db.all<{
    id: string;
    form_id: string;
    friend_id: string | null;
    data: string;
    created_at: string;
    friend_name: string | null;
  }>(sql`
    SELECT fs.id, fs.form_id, fs.friend_id, fs.data, fs.created_at, f.display_name AS friend_name
      FROM form_submissions fs
      LEFT JOIN friends f ON f.id = fs.friend_id
     WHERE fs.form_id = ${formId} ${accountId ? sql`AND f.line_account_id = ${accountId}` : sql``}
     ORDER BY fs.created_at DESC, fs.id DESC`);
  return rows.map((r) =>
    serializeSubmission({ id: r.id, formId: r.form_id, friendId: r.friend_id, data: r.data, createdAt: r.created_at }, r.friend_name),
  );
}
