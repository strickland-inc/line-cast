// 旧来の Google カレンダー連携（/api/integrations/google-calendar/*、calendar_bookings）。
// サロン予約とは別の系統。Google が失敗しても D1 だけで続ける（fail open）。
// - トークンは暗号化して保存する（connections.ts の sealToken）
// - slots の D1 の予約の絞り込みは JST で行う。日付に時差を付けずに比べると、JST の午前の予約が漏れる
// - 状態の値を確かめて 400 にする（CHECK 違反を 500 にしない）
import { calendarBookings, googleCalendarConnections } from '@schema';
import type { Context } from 'hono';
import { asc, db, desc, eq, sql } from 'void/db';
import { jstNow, toJstString } from '../time';
import { clientForConnection, decryptConnection, sealToken, type ConnectionRow } from './connections';
import type { GoogleCalendarClient } from './google';

export type CalendarBookingRow = typeof calendarBookings.$inferSelect;

/** 本文を JSON のオブジェクトとして読む。読めなければ空のオブジェクト（必須の検査で 400 にする） */
export async function readJsonObject(c: Context): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch(() => null);
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

export function serializeConnection(row: ConnectionRow) {
  return {
    id: row.id,
    calendarId: row.calendarId,
    authType: row.authType,
    isActive: Boolean(row.isActive),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listConnections(): Promise<ConnectionRow[]> {
  return db.select().from(googleCalendarConnections).orderBy(desc(googleCalendarConnections.createdAt));
}

export async function getConnection(id: string): Promise<ConnectionRow | null> {
  const [row] = await db.select().from(googleCalendarConnections).where(eq(googleCalendarConnections.id, id)).limit(1);
  return row ?? null;
}

export interface CreateConnectionInput {
  calendarId: string;
  authType?: string;
  lineAccountId?: string | null;
  staffId?: string | null;
  accessToken?: string | null;
  refreshToken?: string | null;
  apiKey?: string | null;
}

/** 接続を登録する。トークンは暗号化して書く（鍵が無ければ TokenEncryptionUnavailableError） */
export async function createConnection(input: CreateConnectionInput): Promise<ConnectionRow> {
  const id = crypto.randomUUID();
  const now = jstNow();
  await db.insert(googleCalendarConnections).values({
    id,
    calendarId: input.calendarId,
    lineAccountId: input.lineAccountId ?? null,
    staffId: input.staffId ?? null,
    // authType を省いたときは NOT NULL で落ちないよう、列の既定値 api_key に揃える
    authType: input.authType ?? 'api_key',
    accessToken: await sealToken(input.accessToken),
    refreshToken: await sealToken(input.refreshToken),
    apiKey: await sealToken(input.apiKey),
    createdAt: now,
    updatedAt: now,
  });
  return (await getConnection(id))!;
}

/** 物理削除。calendar_bookings は外部キーの CASCADE で消える。無くても成功 */
export async function deleteConnection(id: string): Promise<void> {
  await db.delete(googleCalendarConnections).where(eq(googleCalendarConnections.id, id));
}

/** 保存されたトークンで Calendar のクライアントを作る。使えるトークンが無ければ null */
async function legacyClient(row: ConnectionRow): Promise<GoogleCalendarClient | null> {
  const usable =
    Boolean(row.accessToken) || row.authType === 'service_account' || (row.authType === 'oauth' && Boolean(row.refreshToken));
  if (!usable) return null;
  return clientForConnection(await decryptConnection(row));
}

export interface SlotQuery {
  connectionId: string;
  date: string;
  slotMinutes: number;
  startHour: number;
  endHour: number;
}

export function serializeBooking(b: CalendarBookingRow, withMetadata: boolean) {
  return {
    id: b.id,
    connectionId: b.connectionId,
    friendId: b.friendId,
    eventId: b.eventId,
    title: b.title,
    startAt: b.startAt,
    endAt: b.endAt,
    status: b.status,
    ...(withMetadata ? { metadata: b.metadata ? (JSON.parse(b.metadata) as unknown) : null } : {}),
    createdAt: b.createdAt,
  };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 1日の枠と空き。D1 の予約と、トークンがあれば Google の予定（失敗は無視）を重ねる */
export async function computeLegacySlots(row: ConnectionRow, q: SlotQuery): Promise<Array<{ startAt: string; endAt: string; available: boolean }>> {
  const dayStart = new Date(`${q.date}T${pad(q.startHour)}:00:00+09:00`);
  const dayEnd = new Date(`${q.date}T${pad(q.endHour)}:00:00+09:00`);
  const booked = await db.all<{ start_at: string; end_at: string }>(sql`
    SELECT start_at, end_at FROM calendar_bookings
     WHERE connection_id = ${q.connectionId}
       AND julianday(start_at) < julianday(${dayEnd.toISOString()})
       AND julianday(end_at) > julianday(${dayStart.toISOString()})
       AND status != 'cancelled'
     ORDER BY julianday(start_at) ASC`);

  let busy: Array<{ start: string; end: string }> = [];
  try {
    const client = await legacyClient(row);
    if (client) busy = await client.getFreeBusy(dayStart.toISOString(), dayEnd.toISOString());
  } catch (error) {
    console.warn('[calendar] Google FreeBusy failed (falling back to D1 only)', error);
  }

  const overlaps = (s: number, e: number, list: Array<{ start: string; end: string }>) =>
    list.some((i) => s < new Date(i.end).getTime() && e > new Date(i.start).getTime());
  const d1 = booked.map((b) => ({ start: b.start_at, end: b.end_at }));

  const slots: Array<{ startAt: string; endAt: string; available: boolean }> = [];
  for (let h = q.startHour; h < q.endHour; h += q.slotMinutes / 60) {
    const start = dayStart.getTime() + (h - q.startHour) * 60 * 60_000;
    const end = start + q.slotMinutes * 60_000;
    slots.push({
      startAt: toJstString(new Date(start)),
      endAt: toJstString(new Date(end)),
      available: !overlaps(start, end, d1) && !overlaps(start, end, busy),
    });
  }
  return slots;
}

export async function listBookings(opts: { connectionId?: string; friendId?: string }): Promise<CalendarBookingRow[]> {
  const order = asc(calendarBookings.startAt);
  if (opts.friendId) return db.select().from(calendarBookings).where(eq(calendarBookings.friendId, opts.friendId)).orderBy(order);
  if (opts.connectionId) return db.select().from(calendarBookings).where(eq(calendarBookings.connectionId, opts.connectionId)).orderBy(order);
  return db.select().from(calendarBookings).orderBy(order);
}

export interface CreateLegacyBookingInput {
  connectionId: string;
  friendId?: string | null;
  title: string;
  startAt: string;
  endAt: string;
  description?: string;
  metadata?: Record<string, unknown>;
}

/** 予約を作り、トークンがあれば Google に予定を作る（失敗しても予約は残す） */
export async function createLegacyBooking(input: CreateLegacyBookingInput): Promise<CalendarBookingRow> {
  const id = crypto.randomUUID();
  const now = jstNow();
  await db.insert(calendarBookings).values({
    id,
    connectionId: input.connectionId,
    friendId: input.friendId ?? null,
    eventId: null,
    title: input.title,
    startAt: input.startAt,
    endAt: input.endAt,
    metadata: input.metadata ? JSON.stringify(input.metadata) : null,
    createdAt: now,
    updatedAt: now,
  });
  const connection = await getConnection(input.connectionId);
  if (connection) {
    try {
      const client = await legacyClient(connection);
      if (client) {
        const { eventId } = await client.createEvent({ summary: input.title, start: input.startAt, end: input.endAt, description: input.description });
        await db.update(calendarBookings).set({ eventId, updatedAt: jstNow() }).where(eq(calendarBookings.id, id));
      }
    } catch (error) {
      console.warn('[calendar] Google createEvent failed (booking still created in D1)', error);
    }
  }
  const [row] = await db.select().from(calendarBookings).where(eq(calendarBookings.id, id)).limit(1);
  return row!;
}

export const LEGACY_BOOKING_STATUSES = ['confirmed', 'cancelled', 'completed'] as const;
export type LegacyBookingStatus = (typeof LEGACY_BOOKING_STATUSES)[number];

/** 状態を変える。cancelled なら Google の予定を消す（失敗は無視）。行が無くても成功 */
export async function updateLegacyBookingStatus(id: string, status: LegacyBookingStatus): Promise<void> {
  if (status === 'cancelled') {
    const [booking] = await db.select().from(calendarBookings).where(eq(calendarBookings.id, id)).limit(1);
    if (booking?.eventId) {
      const connection = await getConnection(booking.connectionId);
      try {
        const client = connection ? await legacyClient(connection) : null;
        if (client) await client.deleteEvent(booking.eventId);
      } catch (error) {
        console.warn('[calendar] Google deleteEvent failed (status still updated in D1)', error);
      }
    }
  }
  await db.update(calendarBookings).set({ status, updatedAt: jstNow() }).where(eq(calendarBookings.id, id));
}
