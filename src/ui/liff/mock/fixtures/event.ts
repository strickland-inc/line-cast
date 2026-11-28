// `?page=event` と `?page=event-me` の偽の API。本物と同じく封筒なしの本文を返す（routes/api/liff/events/**）。
// 印: `empty` は枠と予約を空にする。イベント ID `ev-limit` は予約済みで上限 1、`ev-approval` は承認制で上限 2、`ev-missing` は 404
import { fail, type MockReply, type MockRoute } from '../types';

const HOUR = 3600_000;
const iso = (offsetHours: number) => new Date(Date.now() + offsetHours * HOUR).toISOString();

interface MockBooking {
  id: string;
  event_id: string;
  status: string;
  customer_note: string | null;
  slot_starts_at: string;
  slot_ends_at: string;
  cancel_deadline_hours_before: number | null;
}

const EVENTS: Record<string, { name: string; requires_approval: number; max: number | null; cancel: number | null; venue: string | null }> = {
  'ev-mock': { name: '春の相談会', requires_approval: 0, max: null, cancel: 24, venue: '試験会場 3階ホール' },
  'ev-approval': { name: '少人数の勉強会', requires_approval: 1, max: 2, cancel: 24, venue: null },
  'ev-limit': { name: '体験ワークショップ', requires_approval: 0, max: 1, cancel: null, venue: 'オンライン' },
};

let bookings: MockBooking[] | null = null;

/** 画面の操作（キャンセル）で書き換えた予約を最初の状態へ戻す。試験が使う */
export function resetEventMock(): void {
  bookings = null;
}

function store(empty: boolean): MockBooking[] {
  bookings ??= empty
    ? []
    : [
        { id: 'bk-1', event_id: 'ev-mock', status: 'confirmed', customer_note: null, slot_starts_at: iso(72), slot_ends_at: iso(73), cancel_deadline_hours_before: 24 },
        { id: 'bk-2', event_id: 'ev-approval', status: 'requested', customer_note: '初参加です', slot_starts_at: iso(30), slot_ends_at: iso(31), cancel_deadline_hours_before: 24 },
        { id: 'bk-3', event_id: 'ev-limit', status: 'confirmed', customer_note: null, slot_starts_at: iso(100), slot_ends_at: iso(101), cancel_deadline_hours_before: null },
        { id: 'bk-4', event_id: 'ev-mock', status: 'attended', customer_note: null, slot_starts_at: iso(-200), slot_ends_at: iso(-199), cancel_deadline_hours_before: 24 },
        { id: 'bk-5', event_id: 'ev-mock', status: 'cancelled', customer_note: null, slot_starts_at: iso(-50), slot_ends_at: iso(-49), cancel_deadline_hours_before: 24 },
      ];
  return bookings;
}

function view(b: MockBooking, detail: boolean) {
  const e = EVENTS[b.event_id]!;
  return {
    id: b.id,
    event_id: b.event_id,
    status: b.status,
    customer_note: b.customer_note,
    event_name: e.name,
    event_image_url: null,
    venue_name: e.venue,
    venue_url: e.venue ? 'https://example.com/venue' : null,
    cancel_deadline_hours_before: b.cancel_deadline_hours_before,
    slot_starts_at: b.slot_starts_at,
    slot_ends_at: b.slot_ends_at,
    ...(detail
      ? { event_description: '当日は受付で名前をお伝えください。\nお持ち物は特にありません。', confirmation_message_extra: b.status === 'confirmed' ? '入口は北側です。\n当日の連絡先: 090-0000-0000' : null }
      : {}),
  };
}

const raw = (body: unknown, status = 200): MockReply => ({ status, body });

export const routes: MockRoute[] = [
  {
    method: 'POST',
    path: /^\/api\/liff\/events\/me\/([^/]+)\/cancel$/,
    handle: (req) => {
      const b = store(req.scenario.has('empty')).find((x) => x.id === req.url.pathname.split('/')[5]);
      if (!b) return fail(404, 'not_found');
      if (b.cancel_deadline_hours_before == null) return fail(403, 'cancel_not_allowed');
      b.status = 'cancelled';
      return raw({ ok: true });
    },
  },
  {
    method: 'GET',
    path: /^\/api\/liff\/events\/me\/([^/]+)$/,
    handle: (req) => {
      const b = store(req.scenario.has('empty')).find((x) => x.id === req.url.pathname.split('/')[5]);
      return b ? raw(view(b, true)) : fail(404, 'not_found');
    },
  },
  {
    method: 'GET',
    path: /^\/api\/liff\/events\/me$/,
    handle: (req) => {
      const now = Date.now();
      const past = req.url.searchParams.get('tab') === 'past';
      const items = store(req.scenario.has('empty'))
        .filter((b) => {
          const upcoming = (b.status === 'requested' || b.status === 'confirmed') && new Date(b.slot_starts_at).getTime() >= now;
          return past ? !upcoming : upcoming;
        })
        .map((b) => view(b, false));
      return raw({ items });
    },
  },
  {
    method: 'GET',
    path: /^\/api\/liff\/events\/([^/]+)\/slots$/,
    handle: (req) => {
      const id = req.url.pathname.split('/')[4]!;
      if (!EVENTS[id]) return fail(404, 'not_found');
      if (req.scenario.has('empty')) return raw({ items: [] });
      const slot = (n: number, h: number, capacity: number | null, remaining: number | null) => ({
        id: `slot-${n}`,
        event_id: id,
        starts_at: iso(h),
        ends_at: iso(h + 1),
        capacity,
        is_active: 1,
        active_count: capacity == null || remaining == null ? 0 : capacity - remaining,
        remaining,
      });
      return raw({ items: [slot(1, 48, 10, 4), slot(2, 72, 5, 0), slot(3, 96, null, null)] });
    },
  },
  {
    method: 'POST',
    path: /^\/api\/liff\/events\/([^/]+)\/bookings$/,
    handle: (req) => {
      const id = req.url.pathname.split('/')[4]!;
      const e = EVENTS[id];
      if (!e) return fail(404, 'not_found');
      if (!req.headers.get('Idempotency-Key')) return fail(400, 'idempotency_key_required');
      const body = (req.body ?? {}) as { slot_id?: string; customer_note?: string | null };
      if (body.slot_id === 'slot-2') return fail(409, 'slot_full');
      const status = e.requires_approval === 1 ? 'requested' : 'confirmed';
      return raw({ id: `bk-new-${Date.now()}`, status }, 201);
    },
  },
  {
    method: 'GET',
    path: /^\/api\/liff\/events\/([^/]+)$/,
    handle: (req) => {
      const id = req.url.pathname.split('/')[4]!;
      const e = EVENTS[id];
      if (!e) return fail(404, 'not_found');
      const mine = store(req.scenario.has('empty')).find((b) => b.event_id === id && (b.status === 'requested' || b.status === 'confirmed'));
      return raw({
        id,
        name: e.name,
        venue_name: e.venue,
        venue_url: e.venue ? 'https://example.com/venue' : null,
        image_url: null,
        description: '日々の運用の悩みを、その場で相談できる会です。\n途中参加と途中退出もできます。',
        description_centered: 0,
        max_bookings_per_friend: e.max,
        requires_approval: e.requires_approval,
        cancel_deadline_hours_before: e.cancel,
        my_existing_booking: id === 'ev-limit' ? { id: 'bk-3', status: 'confirmed', slot_starts_at: iso(100), line_account_id: 'acc-mock' } : mine && e.max !== null ? { id: mine.id, status: mine.status, slot_starts_at: mine.slot_starts_at, line_account_id: 'acc-mock' } : null,
      });
    },
  },
];
