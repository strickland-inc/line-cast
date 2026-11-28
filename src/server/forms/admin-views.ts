// /admin/form-submissions の読み取り。フォームの定義は全アカウント共通、回答は選択中のアカウントの友だちの分を出す。
// `scope=all` のときは全アカウントの回答（友だちの無い回答も含む）。
import { db, sql } from 'void/db';
import { serializeSubmission } from './repo';

export type SubmissionScope = 'account' | 'all';

/** 回答の一覧（新しい順、友だちの表示名つき）。accountId を渡すと、その友だちの回答だけ */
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
