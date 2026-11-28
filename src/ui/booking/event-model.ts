// イベント予約の画面（pages/admin/events）で使う型、選択肢、入力の検査。

export type EventTargetType = 'single' | 'multi-account-dedup';

/** 管理 API が返すイベントの行（必要な項目だけ） */
export interface EventRow {
  id: string;
  line_account_id: string;
  name: string;
  venue_name: string | null;
  venue_url: string | null;
  image_url: string | null;
  description: string | null;
  description_centered: number;
  max_bookings_per_friend: number | null;
  requires_approval: number;
  cancel_deadline_hours_before: number | null;
  reminder_day_before_enabled: number;
  reminder_hours_before: number | null;
  is_published: number;
  sort_order: number;
  target_type: EventTargetType;
  account_ids: string | null;
  confirmation_message_extra: string | null;
  reminder_message_extra: string | null;
  og_title: string | null;
  og_description: string | null;
  og_image_url: string | null;
}

export interface EventListItem extends EventRow {
  next_slot_starts_at: string | null;
  total_capacity: number | null;
  total_active: number;
  pending_count: number;
}

export interface SlotRow {
  id: string;
  event_id: string;
  starts_at: string;
  ends_at: string;
  capacity: number | null;
  is_active: number;
  active_count: number;
}

export type EventBookingStatus = 'requested' | 'confirmed' | 'rejected' | 'cancelled' | 'expired' | 'attended' | 'no_show';

export interface EventBookingRow {
  id: string;
  line_account_id: string;
  slot_id: string;
  friend_id: string;
  status: EventBookingStatus;
  requested_at: string;
  slot_starts_at: string;
  slot_ends_at: string;
  friend_display_name: string | null;
}

/** 画面で編集する値。数値の選択肢は文字列で持つ（'' は「なし」） */
export interface EventDraft {
  name: string;
  venue_name: string;
  venue_url: string;
  image_url: string;
  description: string;
  description_centered: boolean;
  max_bookings_per_friend: string;
  target_type: EventTargetType;
  account_ids: string[];
  requires_approval: boolean;
  cancel_deadline_hours_before: string;
  reminder_day_before_enabled: boolean;
  reminder_hours_before: string;
  confirmation_message_extra: string;
  reminder_message_extra: string;
  is_published: boolean;
  og_title: string;
  og_description: string;
  og_image_url: string;
}

export const EVENT_NAME_MAX = 255;
export const EVENT_DESCRIPTION_MAX = 20000;
export const MESSAGE_EXTRA_MAX = 2000;
export const OG_TITLE_MAX = 80;
export const OG_DESCRIPTION_MAX = 200;

export const MAX_BOOKINGS_OPTIONS = [
  { value: '', label: '制限なし' },
  { value: '1', label: '1 回まで' },
  { value: '2', label: '2 回まで' },
  { value: '3', label: '3 回まで' },
  { value: '5', label: '5 回まで' },
];

export const CANCEL_DEADLINE_OPTIONS = [
  { value: '', label: '不可（運営に LINE で連絡してもらう）' },
  { value: '0', label: '直前まで可' },
  { value: '6', label: '6 時間前まで' },
  { value: '12', label: '12 時間前まで' },
  { value: '24', label: '24 時間前まで' },
  { value: '48', label: '48 時間前まで' },
];

export const REMINDER_HOURS_OPTIONS = [
  { value: '', label: '送信しない' },
  { value: '1', label: '1 時間前' },
  { value: '2', label: '2 時間前' },
  { value: '3', label: '3 時間前' },
  { value: '6', label: '6 時間前' },
  { value: '24', label: '24 時間前' },
];

export const BOOKING_STATUS_LABEL: Record<EventBookingStatus, string> = {
  requested: '承認待ち',
  confirmed: '確定',
  rejected: '拒否',
  cancelled: 'キャンセル',
  expired: '期限切れ',
  attended: '参加済',
  no_show: '無断',
};

/** 予約の状態タブの順（既定は承認待ち） */
export const BOOKING_STATUS_TABS: Array<{ value: EventBookingStatus | 'all'; label: string }> = [
  { value: 'requested', label: '承認待ち' },
  { value: 'confirmed', label: '確定' },
  { value: 'rejected', label: '拒否' },
  { value: 'cancelled', label: 'キャンセル' },
  { value: 'expired', label: '期限切れ' },
  { value: 'attended', label: '参加済' },
  { value: 'no_show', label: '無断' },
  { value: 'all', label: '全件' },
];

export function parseIds(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((x): x is string => typeof x === 'string');
  if (typeof value !== 'string' || !value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

const numText = (v: number | null | undefined) => (v == null ? '' : String(v));

export function draftFromEvent(event: EventRow | null, currentAccountId: string): EventDraft {
  const ids = event ? parseIds(event.account_ids) : [];
  return {
    name: event?.name ?? '',
    venue_name: event?.venue_name ?? '',
    venue_url: event?.venue_url ?? '',
    image_url: event?.image_url ?? '',
    description: event?.description ?? '',
    description_centered: event?.description_centered === 1,
    max_bookings_per_friend: numText(event?.max_bookings_per_friend),
    target_type: event?.target_type ?? 'single',
    account_ids: ids.includes(currentAccountId) ? ids : [currentAccountId, ...ids],
    requires_approval: event?.requires_approval === 1,
    cancel_deadline_hours_before: numText(event?.cancel_deadline_hours_before),
    reminder_day_before_enabled: event ? event.reminder_day_before_enabled === 1 : true,
    reminder_hours_before: numText(event?.reminder_hours_before),
    confirmation_message_extra: event?.confirmation_message_extra ?? '',
    reminder_message_extra: event?.reminder_message_extra ?? '',
    is_published: event?.is_published === 1,
    og_title: event?.og_title ?? '',
    og_description: event?.og_description ?? '',
    og_image_url: event?.og_image_url ?? '',
  };
}

export type DraftErrors = Partial<Record<keyof EventDraft, string>>;

/** 画面で先に見る誤り（サーバーも同じ検査をする） */
export function validateDraft(d: EventDraft): DraftErrors {
  const errors: DraftErrors = {};
  if (!d.name.trim()) errors.name = 'イベント名は必須です';
  else if (d.name.length > EVENT_NAME_MAX) errors.name = `イベント名は${EVENT_NAME_MAX}字以内で入力してください`;
  if (d.description.length > EVENT_DESCRIPTION_MAX) errors.description = `詳細は${EVENT_DESCRIPTION_MAX}字以内で入力してください`;
  if (d.target_type === 'multi-account-dedup' && d.account_ids.length === 0) {
    errors.account_ids = '複数アカウント横断の場合は対象アカウントを1件以上選択してください';
  }
  if (d.confirmation_message_extra.length > MESSAGE_EXTRA_MAX) {
    errors.confirmation_message_extra = `追記は${MESSAGE_EXTRA_MAX}字以内で入力してください`;
  }
  if (d.reminder_message_extra.length > MESSAGE_EXTRA_MAX) {
    errors.reminder_message_extra = `追記は${MESSAGE_EXTRA_MAX}字以内で入力してください`;
  }
  if (d.og_title.length > OG_TITLE_MAX) errors.og_title = `タイトルは${OG_TITLE_MAX}字以内で入力してください`;
  if (d.og_description.length > OG_DESCRIPTION_MAX) errors.og_description = `説明は${OG_DESCRIPTION_MAX}字以内で入力してください`;
  for (const key of ['venue_url', 'image_url', 'og_image_url'] as const) {
    const v = d[key].trim();
    if (v && !/^https?:\/\//.test(v)) errors[key] = 'http:// か https:// で始まる URL を入力してください';
  }
  return errors;
}

/** 予約 URL（単一アカウント）。`${apiBase}/o?liffId=…&page=event&id=…` */
export function eventReservationUrl(base: string, liffId: string, eventId: string): string {
  const url = new URL('/o', base);
  url.searchParams.set('liffId', liffId);
  url.searchParams.set('page', 'event');
  url.searchParams.set('id', eventId);
  return url.toString();
}

/** 複数アカウント横断の配信用テンプレート URL。{{liff_id}} は配信時に友だちのアカウントの値に置き換わる */
export function eventTemplateUrl(eventId: string): string {
  return `https://liff.line.me/{{liff_id}}/?page=event&id=${encodeURIComponent(eventId)}&liffId={{liff_id}}`;
}

/** 複数アカウント横断のアカウントごとの固定 URL */
export function eventAccountUrl(liffId: string, eventId: string): string {
  return `https://liff.line.me/${encodeURIComponent(liffId)}/?page=event&id=${encodeURIComponent(eventId)}&liffId=${encodeURIComponent(liffId)}`;
}
