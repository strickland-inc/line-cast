// フォームと回答の読み書き、API の応答の形。
// 時刻は jstNow() で書く（列の DEFAULT は datetime('now') だが、常に値を渡して JST にそろえる）。
import { formOpens, formSubmissions, forms, webinarCtas } from '@schema';
import { db, eq, sql } from 'void/db';
import { resolveDefaultLineAccount } from '../line/accounts';
import { jstNow } from '../time';

export type FormRow = typeof forms.$inferSelect;
export type FormSubmissionRow = typeof formSubmissions.$inferSelect;

export interface FormUsedByAccount {
  id: string;
  name: string;
  country: string | null;
  displayOrder: number;
  count: number;
}

export interface FormField {
  name: string;
  label: string;
  type: string;
  required?: boolean;
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function parseFormFields(row: Pick<FormRow, 'fields'>): unknown[] {
  const value = parseJson<unknown>(row.fields, []);
  return Array.isArray(value) ? value : [];
}

/** 公開 URL（LIFF）。LIFF ID が無いテナントでは null（ホスト直下の URL は liff.init が終わらず動かない） */
export function formPublicUrl(liffId: string | null | undefined, formId: string): string | null {
  return liffId ? `https://liff.line.me/${liffId}?page=form&id=${formId}` : null;
}

/** 有効なアカウントがちょうど1つならその LIFF ID */
export async function defaultLiffId(): Promise<string | null> {
  return (await resolveDefaultLineAccount())?.liffId ?? null;
}

/** 管理用の全項目 */
export function serializeForm(
  row: FormRow,
  extra: { lastSubmittedAt?: string | null; usedByAccounts?: FormUsedByAccount[]; liffId?: string | null } = {},
) {
  return {
    id: row.id,
    formUrl: formPublicUrl(extra.liffId, row.id),
    name: row.name,
    description: row.description,
    fields: parseFormFields(row),
    onSubmitTagId: row.onSubmitTagId,
    onSubmitScenarioId: row.onSubmitScenarioId,
    onSubmitMessageType: row.onSubmitMessageType,
    onSubmitMessageContent: row.onSubmitMessageContent,
    onSubmitWebhookUrl: row.onSubmitWebhookUrl,
    onSubmitWebhookHeaders: row.onSubmitWebhookHeaders,
    onSubmitWebhookFailMessage: row.onSubmitWebhookFailMessage,
    saveToMetadata: Boolean(row.saveToMetadata),
    isActive: Boolean(row.isActive),
    submitCount: row.submitCount,
    ogTitle: row.ogTitle,
    ogDescription: row.ogDescription,
    ogImageUrl: row.ogImageUrl,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastSubmittedAt: extra.lastSubmittedAt ?? null,
    usedByAccounts: extra.usedByAccounts ?? [],
  };
}

/** LIFF に渡す外部 webhook の情報。保存した URL のパス・クエリ・ヘッダは出さず、origin だけ返す */
function publicWebhookConfig(row: FormRow) {
  if (!row.onSubmitWebhookUrl) return { hasSubmitWebhook: false, webhookOrigin: null, webhookGateId: null };
  try {
    const url = new URL(row.onSubmitWebhookUrl);
    const gate = url.pathname.match(/\/engagement-gates\/([^/]+)\/verify\/?$/);
    let gateId: string | null = null;
    if (gate) {
      try {
        gateId = decodeURIComponent(gate[1]!);
      } catch {
        gateId = gate[1]!;
      }
    }
    return { hasSubmitWebhook: true, webhookOrigin: url.origin, webhookGateId: gateId };
  } catch {
    return { hasSubmitWebhook: true, webhookOrigin: null, webhookGateId: null };
  }
}

/** LIFF 用の公開形。非アクティブでも返す（送信のときに 400） */
export function serializePublicForm(row: FormRow, consultationWebinarSlug: string | null) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    fields: parseFormFields(row),
    isActive: Boolean(row.isActive),
    onSubmitMessageContent: row.onSubmitMessageContent,
    onSubmitWebhookFailMessage: row.onSubmitWebhookFailMessage,
    consultationWebinarSlug,
    ...publicWebhookConfig(row),
  };
}

export function serializeSubmission(row: FormSubmissionRow, friendName: string | null = null) {
  return {
    id: row.id,
    formId: row.formId,
    friendId: row.friendId,
    friendName: friendName || null,
    data: parseJson<Record<string, unknown>>(row.data, {}),
    createdAt: row.createdAt,
  };
}

// ─── フォーム ─────────────────────────────────────────────────────────────────

export async function getFormById(id: string): Promise<FormRow | null> {
  const [row] = await db.select().from(forms).where(eq(forms.id, id)).limit(1);
  return row ?? null;
}

interface FormWithStatsRow {
  id: string;
  last_submitted_at: string | null;
  used_by_accounts_json: string | null;
}

/** 一覧（最後の回答が新しい順、回答の無いものは後ろ）。回答のあったアカウントを display_order の順に付ける */
export async function listFormsWithStats() {
  const stats = await db.all<FormWithStatsRow>(sql`
    SELECT f.id,
           (SELECT MAX(created_at) FROM form_submissions WHERE form_id = f.id) AS last_submitted_at,
           (SELECT json_group_array(json_object(
                     'id', la.id, 'name', la.name, 'country', la.country,
                     'displayOrder', la.display_order, 'count', sub.cnt))
              FROM (SELECT fr.line_account_id, COUNT(*) AS cnt
                      FROM form_submissions fs
                      JOIN friends fr ON fr.id = fs.friend_id
                     WHERE fs.form_id = f.id AND fr.line_account_id IS NOT NULL
                     GROUP BY fr.line_account_id) sub
              JOIN line_accounts la ON la.id = sub.line_account_id) AS used_by_accounts_json
      FROM forms f
     ORDER BY CASE WHEN last_submitted_at IS NULL THEN 1 ELSE 0 END,
              last_submitted_at DESC,
              f.created_at DESC`);
  const rows = await db.select().from(forms);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return stats.flatMap((s) => {
    const row = byId.get(s.id);
    if (!row) return [];
    const used = parseJson<FormUsedByAccount[]>(s.used_by_accounts_json, []);
    return [
      {
        row,
        lastSubmittedAt: s.last_submitted_at,
        usedByAccounts: (Array.isArray(used) ? used : []).sort((a, b) => a.displayOrder - b.displayOrder),
      },
    ];
  });
}

export interface FormInput {
  name?: string;
  description?: string | null;
  fields?: unknown[];
  onSubmitTagId?: string | null;
  onSubmitScenarioId?: string | null;
  onSubmitMessageType?: 'text' | 'flex' | null;
  onSubmitMessageContent?: string | null;
  onSubmitWebhookUrl?: string | null;
  onSubmitWebhookHeaders?: string | null;
  onSubmitWebhookFailMessage?: string | null;
  saveToMetadata?: boolean;
  isActive?: boolean;
  ogTitle?: string | null;
  ogDescription?: string | null;
  ogImageUrl?: string | null;
}

export async function createForm(input: FormInput & { name: string }): Promise<FormRow> {
  const now = jstNow();
  const id = crypto.randomUUID();
  await db.insert(forms).values({
    id,
    name: input.name,
    description: input.description ?? null,
    fields: JSON.stringify(input.fields ?? []),
    onSubmitTagId: input.onSubmitTagId ?? null,
    onSubmitScenarioId: input.onSubmitScenarioId ?? null,
    onSubmitMessageType: input.onSubmitMessageType ?? null,
    onSubmitMessageContent: input.onSubmitMessageContent ?? null,
    onSubmitWebhookUrl: input.onSubmitWebhookUrl ?? null,
    onSubmitWebhookHeaders: input.onSubmitWebhookHeaders ?? null,
    onSubmitWebhookFailMessage: input.onSubmitWebhookFailMessage ?? null,
    // 省略は保存する
    saveToMetadata: input.saveToMetadata !== false ? 1 : 0,
    isActive: 1,
    submitCount: 0,
    ogTitle: input.ogTitle ?? null,
    ogDescription: input.ogDescription ?? null,
    ogImageUrl: input.ogImageUrl ?? null,
    createdAt: now,
    updatedAt: now,
  });
  return (await getFormById(id))!;
}

/** 送られた項目だけを変える。無ければ null */
export async function updateForm(id: string, input: FormInput): Promise<FormRow | null> {
  const existing = await getFormById(id);
  if (!existing) return null;
  const set: Partial<typeof forms.$inferInsert> = { updatedAt: jstNow() };
  if (input.name !== undefined) set.name = input.name;
  if (input.description !== undefined) set.description = input.description;
  if (input.fields !== undefined) set.fields = JSON.stringify(input.fields);
  if (input.onSubmitTagId !== undefined) set.onSubmitTagId = input.onSubmitTagId;
  if (input.onSubmitScenarioId !== undefined) set.onSubmitScenarioId = input.onSubmitScenarioId;
  if (input.onSubmitMessageType !== undefined) set.onSubmitMessageType = input.onSubmitMessageType;
  if (input.onSubmitMessageContent !== undefined) set.onSubmitMessageContent = input.onSubmitMessageContent;
  if (input.onSubmitWebhookUrl !== undefined) set.onSubmitWebhookUrl = input.onSubmitWebhookUrl;
  if (input.onSubmitWebhookHeaders !== undefined) set.onSubmitWebhookHeaders = input.onSubmitWebhookHeaders;
  if (input.onSubmitWebhookFailMessage !== undefined) set.onSubmitWebhookFailMessage = input.onSubmitWebhookFailMessage;
  if (input.saveToMetadata !== undefined) set.saveToMetadata = input.saveToMetadata !== false ? 1 : 0;
  if (input.isActive !== undefined) set.isActive = input.isActive ? 1 : 0;
  if (input.ogTitle !== undefined) set.ogTitle = input.ogTitle;
  if (input.ogDescription !== undefined) set.ogDescription = input.ogDescription;
  if (input.ogImageUrl !== undefined) set.ogImageUrl = input.ogImageUrl;
  await db.update(forms).set(set).where(eq(forms.id, id));
  return getFormById(id);
}

/**
 * フォームを消す。参照しているウェビナーの CTA も同時に消す（宙吊りのカードを残さない）。
 * 回答は form_submissions の FK（ON DELETE CASCADE）に従う。form_opens は残る
 */
export async function deleteForm(id: string): Promise<void> {
  await db.batch([
    db.delete(webinarCtas).where(eq(webinarCtas.formId, id)),
    db.delete(forms).where(eq(forms.id, id)),
  ]);
}

/** 進行中のウェビナーの個別相談の導線に入っているフォームなら、そのウェビナーの slug */
export async function consultationWebinarSlugForForm(formId: string): Promise<string | null> {
  const row = await db.get<{ slug: string }>(sql`
    SELECT w.slug
      FROM webinar_ctas wc
      JOIN webinars w ON w.id = wc.webinar_id AND w.status = 'active'
      JOIN webinar_followup_configs cfg
        ON cfg.webinar_id = w.id AND cfg.is_active = 1 AND cfg.booking_menu_id IS NOT NULL
     WHERE wc.form_id = ${formId}
     ORDER BY datetime(COALESCE(cfg.stage_enabled_at, cfg.enabled_at)) DESC, datetime(w.updated_at) DESC
     LIMIT 1`);
  return row?.slug ?? null;
}

// ─── 回答と開封 ───────────────────────────────────────────────────────────────

/** 回答一覧（新しい順、友だちの表示名つき。ページングなし） */
export async function listFormSubmissions(formId: string) {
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
     WHERE fs.form_id = ${formId}
     ORDER BY fs.created_at DESC`);
  return rows.map((r) =>
    serializeSubmission({ id: r.id, formId: r.form_id, friendId: r.friend_id, data: r.data, createdAt: r.created_at }, r.friend_name),
  );
}

/** 回答を保存し、forms.submit_count を 1 増やす */
export async function createFormSubmission(input: {
  formId: string;
  friendId: string | null;
  data: Record<string, unknown>;
}): Promise<FormSubmissionRow> {
  const now = jstNow();
  const row: FormSubmissionRow = {
    id: crypto.randomUUID(),
    formId: input.formId,
    friendId: input.friendId,
    data: JSON.stringify(input.data),
    createdAt: now,
  };
  await db.batch([
    db.insert(formSubmissions).values(row),
    db
      .update(forms)
      .set({ submitCount: sql`${forms.submitCount} + 1`, updatedAt: now })
      .where(eq(forms.id, input.formId)),
  ]);
  return row;
}

export async function recordFormOpen(input: { formId: string; friendId: string | null; friendName: string | null }): Promise<void> {
  await db.insert(formOpens).values({
    id: crypto.randomUUID(),
    formId: input.formId,
    friendId: input.friendId,
    friendName: input.friendName,
    openedAt: jstNow(),
  });
}
