// サロン予約の管理 API（/api/booking/admin/*）。応答は素の JSON（{success} で包まない）。
// どのルートも、まず query の account_id がそのスタッフの扱えるアカウントかを確かめる。
import type { Context } from 'hono';
import { staffAvailabilityRules, staffMenus, staffShifts } from '@schema';
import { db, eq, sql } from 'void/db';
import { googleCredentialsFromEnv, removeBookingFromGoogle, syncConfirmedBookingToGoogle } from '../calendar';
import { rawSql } from '../mileage/raw';
import { requireManageableAccount } from './account-access';
import { getAvailability, jstDate, slotMatches } from './availability';
import { readAvailabilityQuery } from './salon-liff';
import {
  insertBookingIfFree,
  insertConfirmationReminders,
  listMenuStaff,
  loadOfferedMenu,
  nextBookingStatus,
  notifyForBooking,
  readJsonBody,
  runInBackground,
  staffInAccount,
  str,
  type BookingStatus,
} from './salon-common';

type AdminHandler = (c: Context, accountId: string) => Promise<Response>;
type StaffHandler = (c: Context, accountId: string, staffId: string) => Promise<Response>;

export function salonAdmin(handler: AdminHandler): (c: Context) => Promise<Response> {
  return async (c) => {
    const check = await requireManageableAccount(c, 'missing_account_id');
    if (!check.ok) return check.response;
    return handler(c, check.accountId);
  };
}

/** account_id に加え、パスの :id がそのアカウントのスタッフかを確かめる */
export function salonStaffAdmin(handler: StaffHandler): (c: Context) => Promise<Response> {
  return salonAdmin(async (c, accountId) => {
    const staffId = c.req.param('id')!;
    if (!(await staffInAccount(staffId, accountId))) return c.json({ error: 'staff_not_found_in_account' }, 404);
    return handler(c, accountId, staffId);
  });
}

const JST_NOW = sql.raw(`strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours')`);

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function nullableText(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

async function tagExists(tagId: string): Promise<boolean> {
  return Boolean(await db.get(sql`SELECT 1 AS ok FROM tags WHERE id = ${tagId}`));
}

/** auto_tag_id の値。空文字と null は「付けない」 */
function autoTagValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

// ─── メニュー ───────────────────────────────────────────────────────────────

export const listMenus = salonAdmin(async (c, accountId) => {
  const menus = await db.all(sql`
    SELECT id, name, category_label, description, duration_minutes, buffer_after_minutes,
           base_price, sort_order, is_active, auto_tag_id
      FROM menus WHERE line_account_id = ${accountId} AND deleted_at IS NULL
     ORDER BY sort_order ASC, id ASC`);
  return c.json({ menus });
});

/** メニューの本文。name・duration_minutes・base_price が無ければ null（NOT NULL の違反を 500 にしない） */
function readMenuBody(b: Record<string, unknown>) {
  const name = str(b.name);
  const duration = num(b.duration_minutes);
  const price = num(b.base_price);
  if (!name || duration === null || price === null) return null;
  return {
    name,
    categoryLabel: nullableText(b.category_label),
    description: nullableText(b.description),
    duration,
    buffer: num(b.buffer_after_minutes) ?? 0,
    price,
    sortOrder: num(b.sort_order) ?? 0,
  };
}

export const createMenu = salonAdmin(async (c, accountId) => {
  const b = (await readJsonBody(c)) ?? {};
  const menu = readMenuBody(b);
  if (!menu) return c.json({ error: 'missing_params' }, 400);
  const autoTagId = autoTagValue(b.auto_tag_id);
  if (autoTagId && !(await tagExists(autoTagId))) return c.json({ error: 'tag_not_found' }, 400);
  const id = crypto.randomUUID();
  await db.run(sql`
    INSERT INTO menus (id, line_account_id, name, category_label, description, duration_minutes,
                       buffer_after_minutes, base_price, sort_order, auto_tag_id)
    VALUES (${id}, ${accountId}, ${menu.name}, ${menu.categoryLabel}, ${menu.description}, ${menu.duration},
            ${menu.buffer}, ${menu.price}, ${menu.sortOrder}, ${autoTagId})`);
  return c.json({ id }, 201);
});

/** 全項目の更新。auto_tag_id は key があるときだけ書く（古い画面が送らないので、消さない） */
export const updateMenu = salonAdmin(async (c, accountId) => {
  const b = (await readJsonBody(c)) ?? {};
  const menu = readMenuBody(b);
  if (!menu) return c.json({ error: 'missing_params' }, 400);
  const hasAutoTag = Object.prototype.hasOwnProperty.call(b, 'auto_tag_id');
  const autoTagId = hasAutoTag ? autoTagValue(b.auto_tag_id) : null;
  if (autoTagId && !(await tagExists(autoTagId))) return c.json({ error: 'tag_not_found' }, 400);
  const isActive = b.is_active === false ? 0 : 1;
  const autoTagSet = hasAutoTag ? sql`, auto_tag_id = ${autoTagId}` : sql``;
  await db.run(sql`
    UPDATE menus
       SET name = ${menu.name}, category_label = ${menu.categoryLabel}, description = ${menu.description},
           duration_minutes = ${menu.duration}, buffer_after_minutes = ${menu.buffer}, base_price = ${menu.price},
           sort_order = ${menu.sortOrder}, is_active = ${isActive}${autoTagSet}, updated_at = ${JST_NOW}
     WHERE id = ${c.req.param('id')!} AND line_account_id = ${accountId}`);
  return c.json({ ok: true });
});

export const deleteMenu = salonAdmin(async (c, accountId) => {
  await db.run(sql`UPDATE menus SET deleted_at = ${JST_NOW} WHERE id = ${c.req.param('id')!} AND line_account_id = ${accountId}`);
  return c.json({ ok: true });
});

export const adminMenuStaff = salonAdmin(async (c, accountId) => c.json({ staff: await listMenuStaff(accountId, c.req.param('id')!) }));

// ─── 空き枠と代理予約 ───────────────────────────────────────────────────────

/** 管理側はリードタイム 0 分（電話を受けながら、利用者が選べない近い枠も取れる） */
export const adminAvailability = salonAdmin(async (c, accountId) => {
  const q = readAvailabilityQuery(c);
  if (!q.ok) return q.response;
  return c.json(
    await getAvailability({
      lineAccountId: accountId,
      menuId: q.menuId,
      staffId: q.staffId,
      from: q.from,
      to: q.to,
      now: new Date(),
      minLeadTimeMinutes: 0,
      credentials: googleCredentialsFromEnv(),
    }),
  );
});

/** 代理予約。最初から confirmed で作り、リマインダ・Google・確定の通知まで行う。冪等キーは使わない */
export const createProxyBooking = salonAdmin(async (c, accountId) => {
  const b = (await readJsonBody(c)) ?? {};
  const friendId = str(b.friend_id);
  const menuId = str(b.menu_id);
  const staffId = str(b.staff_id);
  const startsAtRaw = str(b.starts_at);
  if (!friendId || !menuId || !staffId || !startsAtRaw) return c.json({ error: 'missing_params' }, 400);

  const friend = await db.get<{ id: string; is_following: number }>(sql`
    SELECT id, is_following FROM friends WHERE id = ${friendId} AND line_account_id = ${accountId}`);
  if (!friend) return c.json({ error: 'friend_not_found' }, 404);
  if (friend.is_following === 0) return c.json({ error: 'cannot_book' }, 403);
  if (!(await staffInAccount(staffId, accountId))) return c.json({ error: 'staff_not_found' }, 404);

  const menu = await loadOfferedMenu(accountId, menuId, staffId);
  if (!menu || menu.is_offered !== 1) return c.json({ error: 'menu_not_offered' }, 422);
  const startsAt = new Date(startsAtRaw);
  if (Number.isNaN(startsAt.getTime())) return c.json({ error: 'invalid_starts_at' }, 422);
  if (startsAt < new Date()) return c.json({ error: 'past_datetime' }, 422);
  const endsAt = new Date(startsAt.getTime() + menu.dur * 60_000);
  const blockEndsAt = new Date(endsAt.getTime() + menu.buffer_after_minutes * 60_000);

  const day = jstDate(startsAt);
  const latest = await getAvailability({
    lineAccountId: accountId,
    menuId,
    staffId,
    from: day,
    to: day,
    now: new Date(),
    minLeadTimeMinutes: 0,
    credentials: googleCredentialsFromEnv(),
  });
  if (!slotMatches(latest, staffId, startsAt.toISOString())) return c.json({ error: 'slot_not_available' }, 422);

  const bookingId = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  const inserted = await insertBookingIfFree({
    id: bookingId,
    lineAccountId: accountId,
    friendId,
    staffId,
    menuId,
    startsAt,
    endsAt,
    blockEndsAt,
    status: 'confirmed',
    customerNote: typeof b.customer_note === 'string' ? b.customer_note : null,
    price: menu.price,
    requestedAt: nowIso,
    decidedAt: nowIso,
  });
  if (!inserted) return c.json({ error: 'slot_conflict' }, 409);

  await insertConfirmationReminders({ bookingId, startsAt, now: new Date() });
  let calendarSync: 'not_configured' | 'synced' | 'failed' = 'not_configured';
  try {
    calendarSync = (await syncConfirmedBookingToGoogle(bookingId)).synced ? 'synced' : 'not_configured';
  } catch (error) {
    calendarSync = 'failed';
    console.error('[booking] Google Calendar sync (proxy-create) failed', error);
  }
  await runInBackground(c, notifyForBooking(bookingId, 'approved'));
  return c.json({ booking_id: bookingId, status: 'confirmed', calendar_sync: calendarSync }, 201);
});

// ─── スタッフ ───────────────────────────────────────────────────────────────

export const listStaff = salonAdmin(async (c, accountId) => {
  const staff = await db.all(sql`
    SELECT s.id, s.name, s.display_name, s.role, s.profile_image_url, s.bio,
           s.sort_order, s.is_designation_optional, s.is_active,
           (EXISTS (SELECT 1 FROM staff_availability_rules r WHERE r.staff_id = s.id AND r.is_active = 1)
            OR EXISTS (SELECT 1 FROM staff_shifts ss WHERE ss.staff_id = s.id AND ss.work_date >= date('now', '+9 hours'))
           ) AS has_working_hours
      FROM staff s
     WHERE s.line_account_id = ${accountId} AND s.deleted_at IS NULL
     ORDER BY s.sort_order ASC, s.id ASC`);
  return c.json({ staff });
});

function readStaffBody(b: Record<string, unknown>) {
  const name = str(b.name);
  const displayName = str(b.display_name);
  if (!name || !displayName) return null;
  return {
    name,
    displayName,
    role: nullableText(b.role),
    profileImageUrl: nullableText(b.profile_image_url),
    bio: nullableText(b.bio),
    sortOrder: num(b.sort_order) ?? 0,
    designationOptional: b.is_designation_optional ? 1 : 0,
  };
}

export const createStaff = salonAdmin(async (c, accountId) => {
  const s = readStaffBody((await readJsonBody(c)) ?? {});
  if (!s) return c.json({ error: 'missing_params' }, 400);
  const id = crypto.randomUUID();
  await db.run(sql`
    INSERT INTO staff (id, line_account_id, name, display_name, role, profile_image_url, bio, sort_order, is_designation_optional)
    VALUES (${id}, ${accountId}, ${s.name}, ${s.displayName}, ${s.role}, ${s.profileImageUrl}, ${s.bio}, ${s.sortOrder}, ${s.designationOptional})`);
  return c.json({ id }, 201);
});

export const updateStaff = salonAdmin(async (c, accountId) => {
  const b = (await readJsonBody(c)) ?? {};
  const s = readStaffBody(b);
  if (!s) return c.json({ error: 'missing_params' }, 400);
  await db.run(sql`
    UPDATE staff
       SET name = ${s.name}, display_name = ${s.displayName}, role = ${s.role}, profile_image_url = ${s.profileImageUrl},
           bio = ${s.bio}, sort_order = ${s.sortOrder}, is_designation_optional = ${s.designationOptional},
           is_active = ${b.is_active === false ? 0 : 1}, updated_at = ${JST_NOW}
     WHERE id = ${c.req.param('id')!} AND line_account_id = ${accountId}`);
  return c.json({ ok: true });
});

export const deleteStaff = salonAdmin(async (c, accountId) => {
  await db.run(sql`UPDATE staff SET deleted_at = ${JST_NOW} WHERE id = ${c.req.param('id')!} AND line_account_id = ${accountId}`);
  return c.json({ ok: true });
});

// ─── スタッフ × メニュー ───────────────────────────────────────────────────

export const getStaffMenus = salonStaffAdmin(async (c, accountId, staffId) => {
  const matrix = await db.all(sql`
    SELECT m.id AS menu_id, m.name, COALESCE(sm.is_offered, 0) AS is_offered,
           sm.override_duration_minutes, sm.override_price
      FROM menus m
      LEFT JOIN staff_menus sm ON sm.staff_id = ${staffId} AND sm.menu_id = m.id
     WHERE m.line_account_id = ${accountId} AND m.deleted_at IS NULL
     ORDER BY m.sort_order ASC`);
  return c.json({ matrix });
});

/**
 * 提供表の総入れ替え。同じアカウントの未削除メニュー以外は黙って捨てる。
 * DELETE と INSERT は1つの batch にして原子的にする。
 */
export const putStaffMenus = salonStaffAdmin(async (c, accountId, staffId) => {
  const b = (await readJsonBody(c)) ?? {};
  if (!Array.isArray(b.menus)) return c.json({ error: 'invalid_menus' }, 400);
  const valid = new Set(
    (await db.all<{ id: string }>(sql`SELECT id FROM menus WHERE line_account_id = ${accountId} AND deleted_at IS NULL`)).map((r) => r.id),
  );
  const rows = (b.menus as Array<Record<string, unknown>>).filter((m) => m && typeof m.menu_id === 'string' && valid.has(m.menu_id));
  await db.batch([
    db.delete(staffMenus).where(eq(staffMenus.staffId, staffId)),
    ...rows.map((m) =>
      db.insert(staffMenus).values({
        staffId,
        menuId: m.menu_id as string,
        isOffered: m.is_offered ? 1 : 0,
        overrideDurationMinutes: num(m.override_duration_minutes),
        overridePrice: num(m.override_price),
      }),
    ),
  ]);
  return c.json({ ok: true });
});

// ─── 曜日の受付時間 ────────────────────────────────────────────────────────

export const getAvailabilityRules = salonStaffAdmin(async (c, _accountId, staffId) => {
  const rules = await db.all(sql`
    SELECT id, weekday, start_time, end_time, is_active FROM staff_availability_rules
     WHERE staff_id = ${staffId} ORDER BY weekday ASC`);
  return c.json({ rules });
});

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const putAvailabilityRules = salonStaffAdmin(async (c, _accountId, staffId) => {
  const b = (await readJsonBody(c)) ?? {};
  if (!Array.isArray(b.rules)) return c.json({ error: 'invalid_rules' }, 400);
  const rules = b.rules as Array<Record<string, unknown>>;
  const seen = new Set<number>();
  for (const rule of rules) {
    const weekday = rule?.weekday;
    if (typeof weekday !== 'number' || !Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
      return c.json({ error: 'invalid_weekday' }, 422);
    }
    if (seen.has(weekday)) return c.json({ error: 'duplicate_weekday' }, 422);
    seen.add(weekday);
    const start = rule.start_time;
    const end = rule.end_time;
    if (typeof start !== 'string' || typeof end !== 'string' || !HHMM.test(start) || !HHMM.test(end) || start >= end) {
      return c.json({ error: 'invalid_time_range' }, 422);
    }
  }
  await db.batch([
    db.delete(staffAvailabilityRules).where(eq(staffAvailabilityRules.staffId, staffId)),
    ...rules.map((rule) =>
      db.insert(staffAvailabilityRules).values({
        id: crypto.randomUUID(),
        staffId,
        weekday: rule.weekday as number,
        startTime: rule.start_time as string,
        endTime: rule.end_time as string,
        isActive: 1,
      }),
    ),
  ]);
  return c.json({ ok: true, count: rules.length });
});

// ─── シフト ─────────────────────────────────────────────────────────────────

export const listShifts = salonStaffAdmin(async (c, _accountId, staffId) => {
  const from = c.req.query('from');
  const to = c.req.query('to');
  const shifts =
    from && to
      ? await db.all(sql`
          SELECT id, work_date, start_time, end_time FROM staff_shifts
           WHERE staff_id = ${staffId} AND work_date BETWEEN ${from} AND ${to} ORDER BY work_date ASC`)
      : await db.all(sql`SELECT id, work_date, start_time, end_time FROM staff_shifts WHERE staff_id = ${staffId} ORDER BY work_date ASC`);
  return c.json({ shifts });
});

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** シフトの upsert。日付と HH:MM の形でないものは 422 */
export const putShifts = salonStaffAdmin(async (c, _accountId, staffId) => {
  const b = (await readJsonBody(c)) ?? {};
  if (!Array.isArray(b.shifts)) return c.json({ error: 'invalid_shifts' }, 400);
  const shifts = b.shifts as Array<Record<string, unknown>>;
  for (const s of shifts) {
    if (typeof s?.work_date !== 'string' || !DATE.test(s.work_date) || typeof s.start_time !== 'string' || typeof s.end_time !== 'string') {
      return c.json({ error: 'invalid_shift' }, 422);
    }
  }
  for (const s of shifts) {
    await db.run(sql`
      INSERT INTO staff_shifts (id, staff_id, work_date, start_time, end_time)
      VALUES (${crypto.randomUUID()}, ${staffId}, ${s.work_date as string}, ${s.start_time as string}, ${s.end_time as string})
      ON CONFLICT(staff_id, work_date) DO UPDATE
         SET start_time = excluded.start_time, end_time = excluded.end_time, updated_at = ${JST_NOW}`);
  }
  return c.json({ ok: true, count: shifts.length });
});

export const deleteShift = salonStaffAdmin(async (c, _accountId, staffId) => {
  await db.run(sql`DELETE FROM staff_shifts WHERE id = ${c.req.param('shiftId')!} AND staff_id = ${staffId}`);
  return c.json({ ok: true });
});

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
/** 一度に作る週の上限（1年あれば足りる） */
const MAX_GENERATE_WEEKS = 53;

/** 週の型からシフトを一括で作る。`inserted` は試みた件数（衝突で入らなかった分も数える。line-harness-oss と同じ） */
export const generateShifts = salonStaffAdmin(async (c, _accountId, staffId) => {
  const b = (await readJsonBody(c)) ?? {};
  const fromDate = str(b.from_date);
  const weeks = num(b.weeks);
  const template = b.weekly_template as Record<string, { start?: unknown; end?: unknown } | null> | undefined;
  if (!fromDate || !weeks || !template || typeof template !== 'object') return c.json({ error: 'missing_params' }, 400);
  if (!DATE.test(fromDate) || weeks < 0 || weeks > MAX_GENERATE_WEEKS) return c.json({ error: 'invalid_params' }, 400);
  const start = new Date(`${fromDate}T00:00:00Z`);
  const values: Array<typeof staffShifts.$inferInsert> = [];
  for (let i = 0; i < Math.floor(weeks) * 7; i++) {
    const d = new Date(start);
    d.setUTCDate(start.getUTCDate() + i);
    const tpl = template[DAY_KEYS[d.getUTCDay()]!];
    if (!tpl || typeof tpl.start !== 'string' || typeof tpl.end !== 'string') continue;
    values.push({ id: crypto.randomUUID(), staffId, workDate: d.toISOString().slice(0, 10), startTime: tpl.start, endTime: tpl.end });
  }
  if (values.length === 0) return c.json({ inserted: 0 });
  const [first, ...rest] = values.map((v) => db.insert(staffShifts).values(v).onConflictDoNothing());
  await db.batch([first!, ...rest]);
  return c.json({ inserted: values.length });
});

// ─── 予約 ───────────────────────────────────────────────────────────────────

/** 一覧。status 省略は requested、`all` は全件（requested_at 降順）、それ以外は starts_at 降順。500 件まで */
export const listRequests = salonAdmin(async (c, accountId) => {
  const status = c.req.query('status');
  const select = `SELECT b.*, m.name AS menu_name, s.display_name AS staff_name, f.display_name AS friend_name
                    FROM bookings b
                    INNER JOIN menus m ON m.id = b.menu_id
                    INNER JOIN staff s ON s.id = b.staff_id
                    LEFT JOIN friends f ON f.id = b.friend_id`;
  const requests =
    status === 'all'
      ? await db.all(rawSql(`${select} WHERE b.line_account_id = ? ORDER BY b.requested_at DESC LIMIT 500`, [accountId]))
      : await db.all(rawSql(`${select} WHERE b.line_account_id = ? AND b.status = ? ORDER BY b.starts_at DESC LIMIT 500`, [accountId, status || 'requested']));
  return c.json({ requests });
});

/**
 * 状態を変える。`WHERE status = <読んだ値>` の条件付き UPDATE で、同時の操作は 409 `concurrent_update`。
 */
export const patchRequest = salonAdmin(async (c, accountId) => {
  const id = c.req.param('id')!;
  const b = (await readJsonBody(c)) ?? {};
  const row = await db.get<{ id: string; status: BookingStatus; starts_at: string }>(sql`
    SELECT id, status, starts_at FROM bookings WHERE id = ${id} AND line_account_id = ${accountId}`);
  if (!row) return c.json({ error: 'not_found' }, 404);
  const next = typeof b.action === 'string' ? nextBookingStatus(row.status, b.action) : null;
  if (!next) return c.json({ error: 'invalid_transition' }, 409);
  const updated = await db.run(sql`
    UPDATE bookings SET status = ${next}, decided_at = ${new Date().toISOString()}, updated_at = ${JST_NOW}
     WHERE id = ${id} AND status = ${row.status}`);
  if ((updated.meta?.changes ?? 0) === 0) return c.json({ error: 'concurrent_update' }, 409);

  if (next === 'confirmed') {
    await insertConfirmationReminders({ bookingId: id, startsAt: new Date(row.starts_at), now: new Date() });
    try {
      await syncConfirmedBookingToGoogle(id);
    } catch (error) {
      console.error('[booking] Google Calendar sync (approve) failed', error);
    }
    await runInBackground(c, notifyForBooking(id, 'approved'));
  } else if (next === 'rejected') {
    await runInBackground(c, notifyForBooking(id, 'rejected'));
  } else if (next === 'cancelled' || next === 'expired') {
    await db.run(sql`UPDATE booking_reminders SET status = 'cancelled' WHERE booking_id = ${id} AND status = 'pending'`);
    await runInBackground(c, removeBookingFromGoogle(id));
  }
  return c.json({ status: next });
});

export const pendingCount = salonAdmin(async (c, accountId) => {
  const row = await db.get<{ cnt: number }>(sql`
    SELECT COUNT(*) AS cnt FROM bookings WHERE line_account_id = ${accountId} AND status = 'requested'`);
  return c.json({ count: row?.cnt ?? 0 });
});
