// イベント予約の管理画面（pages/admin/events）だけが使う読み取り。
// 書き込みと権限の確認は events/booking/admin.ts の処理を admin-views.ts の invokeAdminHandler で呼ぶ。
import { lineAccounts } from '@schema';
import { asc, db } from 'void/db';
import { z } from 'zod';

export interface EventAccountOption {
  id: string;
  name: string;
  country: string | null;
  liffId: string | null;
  isActive: boolean;
}

/** 公開対象の候補と、予約の「経由アカ」の名前に使う。全アカウント（無効も含む）を表示順で返す */
export async function listEventAccounts(): Promise<EventAccountOption[]> {
  const rows = await db
    .select({
      id: lineAccounts.id,
      name: lineAccounts.name,
      country: lineAccounts.country,
      liffId: lineAccounts.liffId,
      isActive: lineAccounts.isActive,
    })
    .from(lineAccounts)
    .orderBy(asc(lineAccounts.displayOrder), asc(lineAccounts.createdAt));
  return rows.map((r) => ({ ...r, isActive: r.isActive === 1 }));
}

export async function listActiveEventAccounts(): Promise<EventAccountOption[]> {
  return (await listEventAccounts()).filter((a) => a.isActive);
}

/** events.account_ids（JSON の文字列）を配列にする。壊れていれば空 */
export function parseAccountIds(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((x): x is string => typeof x === 'string');
  if (typeof value !== 'string' || value === '') return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

// ─── 画面から受ける本文 ─────────────────────────────────────────────────────


const text = (max: number, label: string) =>
  z.string().max(max, { error: `${label}は${max}字以内で入力してください` }).optional().default('');
const url = (label: string) =>
  text(2048, label).refine((v) => v.trim() === '' || /^https?:\/\//.test(v.trim()), {
    error: 'http:// か https:// で始まる URL を入力してください',
  });
/** 選択肢の数値。'' は「なし」（null） */
const choice = z.union([z.string(), z.number(), z.null()]).optional().transform((v, ctx) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) {
    ctx.addIssue({ code: 'custom', message: '選択肢から選んでください' });
    return z.NEVER;
  }
  return n;
});
const flag = z
  .union([z.boolean(), z.literal('1'), z.literal('0'), z.literal('true'), z.literal('false')])
  .optional()
  .transform((v) => v === true || v === '1' || v === 'true');

/** イベントの概要と公開設定（作成・保存で同じ形） */
export const eventDraftBody = z.object({
  name: z
    .string({ error: 'イベント名は必須です' })
    .trim()
    .min(1, { error: 'イベント名は必須です' })
    .max(255, { error: 'イベント名は255字以内で入力してください' }),
  venue_name: text(255, '開催場所'),
  venue_url: url('会場 URL'),
  image_url: url('画像の URL'),
  description: text(20000, '詳細'),
  description_centered: flag,
  max_bookings_per_friend: choice,
  target_type: z.enum(['single', 'multi-account-dedup'], { error: '公開対象を選んでください' }).optional().default('single'),
  account_ids: z.array(z.string()).optional().default([]),
  requires_approval: flag,
  cancel_deadline_hours_before: choice,
  reminder_day_before_enabled: flag,
  reminder_hours_before: choice,
  confirmation_message_extra: text(2000, '追記'),
  reminder_message_extra: text(2000, '追記'),
  is_published: flag,
  og_title: text(80, 'タイトル'),
  og_description: text(200, '説明'),
  og_image_url: url('OGP 画像の URL'),
});

export type EventDraftBody = z.infer<typeof eventDraftBody>;

const orNull = (v: string) => (v.trim() === '' ? null : v.trim());
const bit = (v: boolean) => (v ? 1 : 0);

/**
 * 管理 API（createEvent・updateEvent）に渡す本文にする。全項目を送る。
 * 横断のときは選択中のアカウントを account_ids に必ず入れ、先頭に置く。単一に戻すときは account_ids を消す。
 */
export function toEventPayload(body: EventDraftBody, currentAccountId: string): Record<string, unknown> {
  const multi = body.target_type === 'multi-account-dedup';
  const ids = multi ? [currentAccountId, ...body.account_ids.filter((id) => id !== currentAccountId)] : null;
  return {
    name: body.name,
    venue_name: orNull(body.venue_name),
    venue_url: orNull(body.venue_url),
    image_url: orNull(body.image_url),
    description: body.description.trim() === '' ? null : body.description,
    description_centered: bit(body.description_centered),
    max_bookings_per_friend: body.max_bookings_per_friend,
    requires_approval: bit(body.requires_approval),
    cancel_deadline_hours_before: body.cancel_deadline_hours_before,
    reminder_day_before_enabled: bit(body.reminder_day_before_enabled),
    reminder_hours_before: body.reminder_hours_before,
    is_published: bit(body.is_published),
    target_type: body.target_type,
    account_ids: ids,
    dedup_priority: null,
    confirmation_message_extra: orNull(body.confirmation_message_extra),
    reminder_message_extra: orNull(body.reminder_message_extra),
    og_title: orNull(body.og_title),
    og_description: orNull(body.og_description),
    og_image_url: orNull(body.og_image_url),
  };
}

/** 管理 API の誤りのコードを画面の文に */
export const EVENT_ERROR_MESSAGES: Record<string, string> = {
  account_id_required: 'サイドバーでアカウントを選択してください',
  account_forbidden: 'このアカウントは操作できません',
  not_found: 'イベントが見つかりません。一覧から開き直してください',
  invalid_name: 'イベント名は1〜255字で入力してください',
  invalid_description: '詳細は20000字以内で入力してください',
  invalid_account_ids: '複数アカウント横断の場合は対象アカウントを1件以上選択してください',
  invalid_target_type: '公開対象を選んでください',
  event_has_active_bookings: '承認待ちか確定の予約が残っているため削除できません。先に予約をキャンセルしてください',
  slots_required: '追加する枠がありません',
  invalid_slot_range: '開始時刻は終了時刻より前にしてください',
  invalid_capacity: '定員は1以上の整数で入力してください',
  slot_has_bookings: '予約がある枠は削除できません',
  already_decided: 'この予約はすでに対応済みです。画面を読み直してください',
  invalid_state: 'この予約の状態では、その操作はできません。画面を読み直してください',
  invalid_action: '操作を選び直してください',
  invalid_status: '操作を選び直してください',
};
