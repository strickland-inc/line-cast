// イベント予約の API の呼び出し。応答は封筒なしの本文で、失敗は `{ error: '<コード>' }`。
// 共通の requestJson は `data` を取り出すので使えない（取り出すと常に undefined になる）。
import { apiCall, bearer, LiffApiError, withLiffId } from '../api';
import type { LiffPageContext } from '../session';
import type { EventDetail, EventSlot, HistoryTab, MyBooking } from './types';

async function call<T>(ctx: LiffPageContext, path: string, init: RequestInit = {}): Promise<T> {
  const res = await apiCall(withLiffId(path, ctx.liffId), {
    ...init,
    headers: { ...bearer(ctx.idToken), ...init.headers },
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const code = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' ? body.error : `HTTP ${res.status}`;
    throw new LiffApiError(res.status, code, body);
  }
  return body as T;
}

export const getEvent = (ctx: LiffPageContext, eventId: string) => call<EventDetail>(ctx, `/api/liff/events/${encodeURIComponent(eventId)}`);

export async function getSlots(ctx: LiffPageContext, eventId: string): Promise<EventSlot[]> {
  const res = await call<{ items: EventSlot[] }>(ctx, `/api/liff/events/${encodeURIComponent(eventId)}/slots`);
  return res.items;
}

export async function listMine(ctx: LiffPageContext, tab: HistoryTab): Promise<MyBooking[]> {
  const res = await call<{ items: MyBooking[] }>(ctx, `/api/liff/events/me?tab=${tab}`);
  return res.items;
}

export const getMine = (ctx: LiffPageContext, bookingId: string) => call<MyBooking>(ctx, `/api/liff/events/me/${encodeURIComponent(bookingId)}`);

export interface CreateBookingInput {
  eventId: string;
  slotId: string;
  note: string;
  idempotencyKey: string;
}

export function createBooking(ctx: LiffPageContext, input: CreateBookingInput): Promise<{ id: string; status: string }> {
  return call(ctx, `/api/liff/events/${encodeURIComponent(input.eventId)}/bookings`, {
    method: 'POST',
    headers: { 'Idempotency-Key': input.idempotencyKey },
    body: JSON.stringify({ slot_id: input.slotId, customer_note: input.note || null }),
  });
}

export async function cancelMine(ctx: LiffPageContext, bookingId: string): Promise<void> {
  await call(ctx, `/api/liff/events/me/${encodeURIComponent(bookingId)}/cancel`, { method: 'POST', body: JSON.stringify({}) });
}

/** サーバーの error コードを、利用者に見せる文にする */
export function bookingErrorMessage(err: unknown): string {
  if (!(err instanceof LiffApiError)) return '通信に失敗しました。電波の良い場所で、もう一度お試しください。';
  switch (err.message) {
    case 'slot_full':
      return 'すでに満員になりました。別の日時をお選びください。';
    case 'over_friend_limit':
      return 'このイベントへの予約上限に達しています。';
    case 'slot_started':
      return 'この枠は既に開始されています。';
    case 'slot_inactive':
      return 'この枠は受付を締め切りました。';
    case 'event_unpublished':
      return 'このイベントは現在受付を停止しています。';
    case 'unauthorized':
    case 'friend_not_found':
      return 'LINE 認証に失敗しました。一度トークルームに戻り、友だち追加が完了していることを確認してください。';
    case 'idempotent_in_progress':
      return '前回のリクエストを処理中です。少しお待ちください。';
    case 'invalid_customer_note':
      return '備考は 5000 字以内で入力してください。';
    case 'duplicate_friend_booking': {
      const existing = (err.body as { existing?: { slot_starts_at?: string } } | null)?.existing;
      const when = existing?.slot_starts_at ? formatDateTime(existing.slot_starts_at) : '';
      return `このイベントは既に予約済みです${when ? `（${when}）` : ''}。予約履歴から確認できます。`;
    }
    default:
      return '予約できませんでした。しばらくしてから、もう一度お試しください。';
  }
}

export function cancelErrorMessage(err: unknown): string {
  if (!(err instanceof LiffApiError)) return '通信に失敗しました。電波の良い場所で、もう一度お試しください。';
  switch (err.message) {
    case 'cancel_deadline_passed':
      return 'キャンセル期限を過ぎています。';
    case 'cancel_not_allowed':
      return 'このイベントは LINE からのキャンセルができません。LINE で運営にご連絡ください。';
    case 'invalid_state':
      return 'この予約はキャンセルできない状態です。';
    default:
      return 'キャンセルできませんでした。しばらくしてから、もう一度お試しください。';
  }
}

export function loadErrorMessage(err: unknown): string {
  if (err instanceof LiffApiError && (err.status === 404 || err.message === 'not_found')) {
    return 'このイベントは現在受付を停止しています。または、ご利用中の LINE アカウントでは予約できません。';
  }
  return '読み込めませんでした。電波の良い場所で、もう一度お試しください。';
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('ja-JP', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' });
}

export function formatDateOnly(iso: string): string {
  return new Date(iso).toLocaleString('ja-JP', { year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' });
}

export function formatTimeOnly(iso: string): string {
  return new Date(iso).toLocaleString('ja-JP', { hour: '2-digit', minute: '2-digit' });
}

/** 取り消せるのは、取り消しの期限が設定されていて、まだ過ぎていない有効な予約だけ（サーバーも同じ検査をする） */
export function canCancel(b: MyBooking, now: number = Date.now()): boolean {
  if (b.status !== 'requested' && b.status !== 'confirmed') return false;
  if (b.cancel_deadline_hours_before == null) return false;
  return new Date(b.slot_starts_at).getTime() - b.cancel_deadline_hours_before * 3600_000 > now;
}
