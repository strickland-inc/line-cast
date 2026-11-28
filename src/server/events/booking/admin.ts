// イベント予約の管理 API（/api/events/admin/*）。
// どのルートも query の account_id が要り、そのスタッフの扱えるアカウントかを先に確かめる。
// 応答は封筒なしの JSON（line-harness-oss と同じ。MCP クライアントが読む）（行そのもの、`{ items }`、`{ error }`）。DELETE は 204。
import type { Context } from 'hono';
import { db, sql, type SQL } from 'void/db';
import { currentStaff } from '../../auth';
import { requireManageableAccount } from '../../booking/account-access';
import { notifyBookingFriend } from './notify';
import { cancelPendingRemindersFor, rebuildRemindersForEvent, rebuildRemindersForSlot, scheduleRemindersForConfirmed } from './reminders';
import {
  canTransition,
  EVENT_DESCRIPTION_MAX,
  EVENT_NAME_MAX,
  hasKey,
  MESSAGE_EXTRA_MAX,
  nextStatus,
  ownedByAccountSql,
  ownsEvent,
  readJsonObject,
  utcNow,
  type EventBookingAction,
  type Row,
} from './shared';

type Status = 200 | 201 | 400 | 401 | 403 | 404 | 409 | 410 | 422 | 429 | 500;

export function errorJson(c: Context, code: string, status: Status = 422): Response {
  return c.json({ error: code }, status);
}

/** 管理 API の入口。アカウントを確かめてから fn を呼ぶ */
export async function withAdminAccount(c: Context, fn: (accountId: string) => Promise<Response>): Promise<Response> {
  const check = await requireManageableAccount(c, 'account_id_required');
  if (!check.ok) return check.response;
  return fn(check.accountId);
}

// ─── 入力の検査 ─────────────────────────

const TEXT_FIELDS = ['venue_name', 'venue_url', 'image_url', 'og_title', 'og_description', 'og_image_url'] as const;
const FLAG_FIELDS = ['description_centered', 'requires_approval', 'reminder_day_before_enabled', 'is_published'] as const;
const NON_NEGATIVE_FIELDS = ['cancel_deadline_hours_before', 'reminder_hours_before', 'max_bookings_per_friend'] as const;
const UPDATABLE_EVENT_FIELDS = [
  'name',
  'venue_name',
  'venue_url',
  'image_url',
  'description',
  'description_centered',
  'max_bookings_per_friend',
  'requires_approval',
  'cancel_deadline_hours_before',
  'reminder_day_before_enabled',
  'reminder_hours_before',
  'is_published',
  'sort_order',
  'target_type',
  'confirmation_message_extra',
  'reminder_message_extra',
  'og_title',
  'og_description',
  'og_image_url',
] as const;

export function validateEventInput(body: Row, isCreate: boolean): string | null {
  if (isCreate || hasKey(body, 'name')) {
    const name = body.name;
    if (typeof name !== 'string' || name.length === 0 || name.length > EVENT_NAME_MAX) return 'invalid_name';
  }
  if (hasKey(body, 'description') && body.description != null) {
    if (typeof body.description !== 'string' || body.description.length > EVENT_DESCRIPTION_MAX) return 'invalid_description';
  }
  for (const key of ['confirmation_message_extra', 'reminder_message_extra'] as const) {
    const v = body[key];
    if (hasKey(body, key) && v != null && (typeof v !== 'string' || v.length > MESSAGE_EXTRA_MAX)) return `invalid_${key}`;
  }
  for (const key of NON_NEGATIVE_FIELDS) {
    const v = body[key];
    if (hasKey(body, key) && v != null && (!Number.isInteger(v) || (v as number) < 0)) return `invalid_${key}`;
  }
  for (const key of FLAG_FIELDS) {
    const v = body[key];
    if (hasKey(body, key) && v != null && v !== 0 && v !== 1) return `invalid_${key}`;
  }
  if (hasKey(body, 'sort_order') && body.sort_order != null && !Number.isInteger(body.sort_order)) return 'invalid_sort_order';
  // 型を見ずに D1 へ渡すと object で 500 になるので、文字列か null に限る
  for (const key of TEXT_FIELDS) {
    const v = body[key];
    if (hasKey(body, key) && v != null && typeof v !== 'string') return `invalid_${key}`;
  }
  if (hasKey(body, 'target_type') && body.target_type != null && body.target_type !== 'single' && body.target_type !== 'multi-account-dedup') {
    return 'invalid_target_type';
  }
  if (body.target_type === 'multi-account-dedup') {
    const ids = body.account_ids;
    if (!Array.isArray(ids) || ids.length === 0 || !ids.every((x) => typeof x === 'string' && x.length > 0)) return 'invalid_account_ids';
    if (body.dedup_priority != null) {
      if (!Array.isArray(body.dedup_priority) || !body.dedup_priority.every((x) => typeof x === 'string')) return 'invalid_dedup_priority';
      const idSet = new Set(ids as string[]);
      if (!(body.dedup_priority as string[]).every((x) => idSet.has(x))) return 'dedup_priority_not_subset';
    }
  }
  return null;
}

async function eventRow(id: string): Promise<Row | null> {
  return (await db.get<Row>(sql`SELECT * FROM events WHERE id = ${id}`)) ?? null;
}

// ─── イベント ────────────────────────────────────────────────────────────────

export function createEvent(c: Context): Promise<Response> {
  return withAdminAccount(c, async (accountId) => {
    const body = await readJsonObject(c.req);
    const invalid = validateEventInput(body, true);
    if (invalid) return errorJson(c, invalid, 422);
    const id = crypto.randomUUID();
    const targetType = (body.target_type as string | undefined) ?? 'single';
    const multi = targetType === 'multi-account-dedup';
    const accountIds = multi ? (body.account_ids as string[]) : null;
    const dedupPriority = multi ? ((body.dedup_priority as string[] | undefined) ?? null) : null;
    // multi のときは line_account_id（NOT NULL）に account_ids[0] を入れる
    const lineAccountId = multi ? accountIds![0]! : accountId;
    const v = (key: string, fallback: unknown = null) => (body[key] ?? fallback) as string | number | null;
    await db.run(sql`
      INSERT INTO events (
        id, line_account_id, name, venue_name, venue_url, image_url, description, description_centered,
        max_bookings_per_friend, requires_approval, cancel_deadline_hours_before,
        reminder_day_before_enabled, reminder_hours_before, is_published, sort_order,
        target_type, account_ids, dedup_priority, confirmation_message_extra, reminder_message_extra,
        og_title, og_description, og_image_url
      ) VALUES (
        ${id}, ${lineAccountId}, ${body.name as string}, ${v('venue_name')}, ${v('venue_url')}, ${v('image_url')},
        ${v('description')}, ${v('description_centered', 0)}, ${v('max_bookings_per_friend')}, ${v('requires_approval', 0)},
        ${v('cancel_deadline_hours_before')}, ${v('reminder_day_before_enabled', 1)}, ${v('reminder_hours_before')},
        ${v('is_published', 0)}, ${v('sort_order', 0)}, ${targetType},
        ${accountIds ? JSON.stringify(accountIds) : null}, ${dedupPriority ? JSON.stringify(dedupPriority) : null},
        ${v('confirmation_message_extra')}, ${v('reminder_message_extra')}, ${v('og_title')}, ${v('og_description')}, ${v('og_image_url')}
      )`);
    return c.json(await eventRow(id), 201);
  });
}

export function listEvents(c: Context): Promise<Response> {
  return withAdminAccount(c, async (accountId) => {
    const items = await db.all<Row>(sql`
      SELECT e.*,
             (SELECT MIN(s.starts_at) FROM event_slots s
               WHERE s.event_id = e.id AND s.deleted_at IS NULL AND s.is_active = 1
                 AND s.starts_at >= strftime('%Y-%m-%dT%H:%M:%fZ','now')) AS next_slot_starts_at,
             (SELECT COALESCE(SUM(s.capacity), NULL) FROM event_slots s
               WHERE s.event_id = e.id AND s.deleted_at IS NULL AND s.is_active = 1) AS total_capacity,
             (SELECT COUNT(*) FROM event_bookings b WHERE b.event_id = e.id AND b.status IN ('requested','confirmed')) AS total_active,
             (SELECT COUNT(*) FROM event_bookings b WHERE b.event_id = e.id AND b.status = 'requested') AS pending_count
        FROM events e
       WHERE e.deleted_at IS NULL AND (
         (e.target_type = 'single' AND e.line_account_id = ${accountId})
         OR (e.target_type = 'multi-account-dedup' AND EXISTS (SELECT 1 FROM json_each(e.account_ids) WHERE value = ${accountId}))
       )
       ORDER BY e.sort_order ASC, e.created_at DESC`);
    return c.json({ items });
  });
}

export function getEvent(c: Context): Promise<Response> {
  return withAdminAccount(c, async (accountId) => {
    const row = await db.get<Row>(sql`
      SELECT * FROM events WHERE id = ${c.req.param('id')!} AND deleted_at IS NULL AND ${ownedByAccountSql(accountId)}`);
    if (!row) return errorJson(c, 'not_found', 404);
    return c.json(row);
  });
}

function setList(pairs: Array<[string, unknown]>): SQL {
  return sql.join(
    pairs.map(([column, value]) => sql`${sql.raw(column)} = ${value as string | number | null}`),
    sql`, `,
  );
}

export function updateEvent(c: Context): Promise<Response> {
  return withAdminAccount(c, async (accountId) => {
    const id = c.req.param('id')!;
    if (!(await ownsEvent(id, accountId))) return errorJson(c, 'not_found', 404);
    const body = await readJsonObject(c.req);
    const invalid = validateEventInput(body, false);
    if (invalid) return errorJson(c, invalid, 422);

    const sets: Array<[string, unknown]> = [];
    for (const key of UPDATABLE_EVENT_FIELDS) if (hasKey(body, key)) sets.push([key, body[key] ?? null]);
    for (const key of ['account_ids', 'dedup_priority'] as const) {
      if (hasKey(body, key)) sets.push([key, body[key] == null ? null : JSON.stringify(body[key])]);
    }
    if (body.target_type === 'multi-account-dedup' && Array.isArray(body.account_ids) && body.account_ids.length > 0) {
      sets.push(['line_account_id', body.account_ids[0]]);
    }
    // multi から single に戻すときは、呼んだアカウントを line_account_id に書き戻す
    if (body.target_type === 'single') sets.push(['line_account_id', accountId]);
    if (sets.length === 0) return c.json(await eventRow(id));

    await db.run(sql`UPDATE events SET ${setList(sets)}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ${id}`);
    if (hasKey(body, 'reminder_day_before_enabled') || hasKey(body, 'reminder_hours_before')) {
      await rebuildRemindersForEvent(id);
    }
    return c.json(await eventRow(id));
  });
}

/** イベントを論理削除する。承認待ちか確定の予約が残っていれば 409（消すと管理できないままリマインダが届くため） */
export function deleteEvent(c: Context): Promise<Response> {
  return withAdminAccount(c, async (accountId) => {
    const id = c.req.param('id')!;
    if (!(await ownsEvent(id, accountId))) return errorJson(c, 'not_found', 404);
    const active = await db.get<{ c: number }>(sql`
      SELECT COUNT(*) AS c FROM event_bookings WHERE event_id = ${id} AND status IN ('requested','confirmed')`);
    if ((active?.c ?? 0) > 0) return errorJson(c, 'event_has_active_bookings', 409);
    const now = utcNow();
    const result = await db.run(sql`
      UPDATE events SET deleted_at = ${now}, updated_at = ${now} WHERE id = ${id} AND deleted_at IS NULL`);
    if ((result.meta?.changes ?? 0) === 0) return errorJson(c, 'not_found', 404);
    return c.body(null, 204);
  });
}

// ─── 枠 ──────────────────────────────────────────────────────────────────────

interface SlotInput {
  starts_at?: unknown;
  ends_at?: unknown;
  capacity?: unknown;
  is_active?: unknown;
  sort_order?: unknown;
}

function validateSlot(s: SlotInput, isCreate: boolean): string | null {
  if (isCreate) {
    if (typeof s.starts_at !== 'string' || typeof s.ends_at !== 'string' || s.starts_at >= s.ends_at) return 'invalid_slot_range';
  } else {
    if (s.starts_at != null && typeof s.starts_at !== 'string') return 'invalid_slot_range';
    if (s.ends_at != null && typeof s.ends_at !== 'string') return 'invalid_slot_range';
    if (typeof s.starts_at === 'string' && typeof s.ends_at === 'string' && s.starts_at >= s.ends_at) return 'invalid_slot_range';
  }
  if (s.capacity != null && (!Number.isInteger(s.capacity) || (s.capacity as number) < 1)) return 'invalid_capacity';
  if (s.is_active != null && s.is_active !== 0 && s.is_active !== 1) return 'invalid_is_active';
  if (s.sort_order != null && !Number.isInteger(s.sort_order)) return 'invalid_sort_order';
  return null;
}

export function listSlots(c: Context): Promise<Response> {
  return withAdminAccount(c, async (accountId) => {
    const eventId = c.req.param('id')!;
    if (!(await ownsEvent(eventId, accountId))) return errorJson(c, 'not_found', 404);
    const items = await db.all<Row>(sql`
      SELECT s.*,
             (SELECT COUNT(*) FROM event_bookings b WHERE b.slot_id = s.id AND b.status IN ('requested','confirmed')) AS active_count
        FROM event_slots s
       WHERE s.event_id = ${eventId} AND s.deleted_at IS NULL
       ORDER BY s.sort_order ASC, s.starts_at ASC`);
    return c.json({ items });
  });
}

/** 枠をまとめて足す。全部を確かめてから入れる（途中の1件が落ちても前の分が残らない） */
export function createSlots(c: Context): Promise<Response> {
  return withAdminAccount(c, async (accountId) => {
    const eventId = c.req.param('id')!;
    if (!(await ownsEvent(eventId, accountId))) return errorJson(c, 'not_found', 404);
    const body = await readJsonObject(c.req);
    const slots = body.slots;
    if (!Array.isArray(slots) || slots.length === 0) return errorJson(c, 'slots_required', 422);
    for (const s of slots) {
      const invalid = validateSlot((s ?? {}) as SlotInput, true);
      if (invalid) return errorJson(c, invalid, 422);
    }
    const items: Row[] = [];
    for (const raw of slots as SlotInput[]) {
      const id = crypto.randomUUID();
      await db.run(sql`
        INSERT INTO event_slots (id, event_id, starts_at, ends_at, capacity, is_active, sort_order)
        VALUES (${id}, ${eventId}, ${raw.starts_at as string}, ${raw.ends_at as string},
                ${(raw.capacity as number | null | undefined) ?? null}, ${(raw.is_active as number | undefined) ?? 1}, ${(raw.sort_order as number | undefined) ?? 0})`);
      const row = await db.get<Row>(sql`SELECT * FROM event_slots WHERE id = ${id}`);
      if (row) items.push(row);
    }
    return c.json({ items }, 201);
  });
}

export function updateSlot(c: Context): Promise<Response> {
  return withAdminAccount(c, async (accountId) => {
    const eventId = c.req.param('id')!;
    const slotId = c.req.param('slotId')!;
    if (!(await ownsEvent(eventId, accountId))) return errorJson(c, 'not_found', 404);
    const slot = await db.get<Row>(sql`SELECT * FROM event_slots WHERE id = ${slotId} AND event_id = ${eventId} AND deleted_at IS NULL`);
    if (!slot) return errorJson(c, 'not_found', 404);
    const body = (await readJsonObject(c.req)) as SlotInput & Row;
    const invalid = validateSlot(
      {
        starts_at: body.starts_at ?? slot.starts_at,
        ends_at: body.ends_at ?? slot.ends_at,
        capacity: body.capacity,
        is_active: body.is_active,
        sort_order: body.sort_order,
      },
      false,
    );
    if (invalid) return errorJson(c, invalid, 422);
    const sets: Array<[string, unknown]> = [];
    for (const key of ['starts_at', 'ends_at', 'capacity', 'is_active', 'sort_order'] as const) {
      if (hasKey(body, key)) sets.push([key, body[key] ?? null]);
    }
    if (sets.length === 0) return c.json(slot);
    await db.run(sql`UPDATE event_slots SET ${setList(sets)}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ${slotId}`);
    if (hasKey(body, 'starts_at')) await rebuildRemindersForSlot(slotId);
    return c.json(await db.get<Row>(sql`SELECT * FROM event_slots WHERE id = ${slotId}`));
  });
}

export function deleteSlot(c: Context): Promise<Response> {
  return withAdminAccount(c, async (accountId) => {
    const eventId = c.req.param('id')!;
    const slotId = c.req.param('slotId')!;
    if (!(await ownsEvent(eventId, accountId))) return errorJson(c, 'not_found', 404);
    const slot = await db.get<{ id: string }>(sql`SELECT id FROM event_slots WHERE id = ${slotId} AND event_id = ${eventId} AND deleted_at IS NULL`);
    if (!slot) return errorJson(c, 'not_found', 404);
    const active = await db.get<{ c: number }>(sql`
      SELECT COUNT(*) AS c FROM event_bookings WHERE slot_id = ${slotId} AND status IN ('requested','confirmed')`);
    if ((active?.c ?? 0) > 0) return errorJson(c, 'slot_has_bookings', 409);
    const now = utcNow();
    await db.run(sql`UPDATE event_slots SET deleted_at = ${now}, updated_at = ${now} WHERE id = ${slotId}`);
    return c.body(null, 204);
  });
}

// ─── 予約の対応 ─────────────────────────────────────────────────────────────

/** 承認待ちの件数。予約の line_account_id で数える（multi のイベントで別アカウント経由の予約は数えない） */
export function pendingCount(c: Context): Promise<Response> {
  return withAdminAccount(c, async (accountId) => {
    const row = await db.get<{ c: number }>(sql`
      SELECT COUNT(*) AS c FROM event_bookings WHERE line_account_id = ${accountId} AND status = 'requested'`);
    return c.json({ count: row?.c ?? 0 });
  });
}

export function listBookings(c: Context): Promise<Response> {
  return withAdminAccount(c, async (accountId) => {
    const eventId = c.req.param('id')!;
    if (!(await ownsEvent(eventId, accountId))) return errorJson(c, 'not_found', 404);
    const conditions: SQL[] = [sql`b.event_id = ${eventId}`];
    const status = c.req.query('status');
    const slotId = c.req.query('slot_id');
    if (status) conditions.push(sql`b.status = ${status}`);
    if (slotId) conditions.push(sql`b.slot_id = ${slotId}`);
    const items = await db.all<Row>(sql`
      SELECT b.*, s.starts_at AS slot_starts_at, s.ends_at AS slot_ends_at,
             f.display_name AS friend_display_name, f.line_user_id AS friend_line_user_id
        FROM event_bookings b
        JOIN event_slots s ON s.id = b.slot_id
        LEFT JOIN friends f ON f.id = b.friend_id
       WHERE ${sql.join(conditions, sql` AND `)}
       ORDER BY b.requested_at DESC`);
    return c.json({ items });
  });
}

interface BookingForAction {
  id: string;
  line_account_id: string;
  event_id: string;
  slot_id: string;
  friend_id: string;
  status: string;
  decided_at: string | null;
}

/** 予約は event_id だけで引く。multi のイベントでは別アカウント経由の予約も、所有するアカウントから扱える */
async function bookingForAction(eventId: string, bookingId: string): Promise<BookingForAction | null> {
  return (
    (await db.get<BookingForAction>(sql`
      SELECT id, line_account_id, event_id, slot_id, friend_id, status, decided_at
        FROM event_bookings WHERE id = ${bookingId} AND event_id = ${eventId}`)) ?? null
  );
}

async function bookingRow(id: string): Promise<Row | null> {
  return (await db.get<Row>(sql`SELECT * FROM event_bookings WHERE id = ${id}`)) ?? null;
}

export function decideBooking(c: Context): Promise<Response> {
  return withAdminAccount(c, async (accountId) => {
    const eventId = c.req.param('id')!;
    if (!(await ownsEvent(eventId, accountId))) return errorJson(c, 'not_found', 404);
    const booking = await bookingForAction(eventId, c.req.param('bookingId')!);
    if (!booking) return errorJson(c, 'not_found', 404);
    if (booking.decided_at != null) return errorJson(c, 'already_decided', 409);
    const body = await readJsonObject(c.req);
    if (body.action !== 'confirm' && body.action !== 'reject') return errorJson(c, 'invalid_action', 422);
    const action: EventBookingAction = body.action;
    if (!canTransition(booking.status, action)) return errorJson(c, 'invalid_state', 409);
    const next = nextStatus(booking.status, action);
    const now = utcNow();
    // 2人の担当者が同時に決めても、片方だけが通る
    const updated = await db.run(sql`
      UPDATE event_bookings SET status = ${next}, decided_at = ${now}, decided_by_staff_id = ${currentStaff(c).id}, updated_at = ${now}
       WHERE id = ${booking.id} AND status = ${booking.status} AND decided_at IS NULL`);
    if ((updated.meta?.changes ?? 0) === 0) return errorJson(c, 'already_decided', 409);
    if (action === 'reject' && typeof body.reason === 'string' && body.reason) {
      await db.run(sql`
        UPDATE event_bookings SET internal_note = COALESCE(internal_note || char(10), '') || ${`[reject reason] ${body.reason}`}, updated_at = ${now}
         WHERE id = ${booking.id}`);
    }
    if (action === 'confirm') await scheduleRemindersForConfirmed(booking.id);
    await notifyBookingFriend(booking.id, action === 'confirm' ? 'confirmed' : 'rejected');
    return c.json(await bookingRow(booking.id));
  });
}

export function cancelBookingByAdmin(c: Context): Promise<Response> {
  return withAdminAccount(c, async (accountId) => {
    const eventId = c.req.param('id')!;
    if (!(await ownsEvent(eventId, accountId))) return errorJson(c, 'not_found', 404);
    const booking = await bookingForAction(eventId, c.req.param('bookingId')!);
    if (!booking) return errorJson(c, 'not_found', 404);
    if (!canTransition(booking.status, 'cancel')) return errorJson(c, 'invalid_state', 409);
    const now = utcNow();
    const updated = await db.run(sql`
      UPDATE event_bookings SET status = 'cancelled', cancelled_at = ${now}, cancelled_by = 'admin', updated_at = ${now}
       WHERE id = ${booking.id} AND status = ${booking.status}`);
    if ((updated.meta?.changes ?? 0) === 0) return errorJson(c, 'invalid_state', 409);
    await cancelPendingRemindersFor(booking.id);
    await notifyBookingFriend(booking.id, 'cancelled_by_admin');
    return c.json({ ok: true });
  });
}

export function updateBooking(c: Context): Promise<Response> {
  return withAdminAccount(c, async (accountId) => {
    const eventId = c.req.param('id')!;
    if (!(await ownsEvent(eventId, accountId))) return errorJson(c, 'not_found', 404);
    const booking = await bookingForAction(eventId, c.req.param('bookingId')!);
    if (!booking) return errorJson(c, 'not_found', 404);
    const body = await readJsonObject(c.req);
    const sets: Array<[string, unknown]> = [];
    if ('internal_note' in body) {
      if (body.internal_note != null && typeof body.internal_note !== 'string') return errorJson(c, 'invalid_internal_note', 422);
      sets.push(['internal_note', body.internal_note ?? null]);
    }
    if (body.status === 'no_show' || body.status === 'attended') {
      const action: EventBookingAction = body.status === 'attended' ? 'mark_attended' : 'mark_no_show';
      if (!canTransition(booking.status, action)) return errorJson(c, 'invalid_state', 409);
      sets.push(['status', body.status]);
    } else if (body.status != null) {
      return errorJson(c, 'invalid_status', 422);
    }
    if (sets.length === 0) return c.json(await bookingRow(booking.id));
    const updated = await db.run(sql`
      UPDATE event_bookings SET ${setList(sets)}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
       WHERE id = ${booking.id} AND status = ${booking.status}`);
    if ((updated.meta?.changes ?? 0) === 0) return errorJson(c, 'invalid_state', 409);
    return c.json(await bookingRow(booking.id));
  });
}
