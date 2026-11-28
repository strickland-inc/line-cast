// サロン予約のテストのデータ。アカウント（liffId つき）、スタッフ、メニュー、提供表、曜日の受付時間、友だち。
import { sql } from 'drizzle-orm';
import { createFriend, createLineAccount, createStaff as createStaffMember, testDb } from '../helpers';
import type { FriendRow, LineAccountRow, StaffRow } from '../helpers/factories';

export const LIFF_ID = '1000000000-salon';
export const ID_TOKEN = 'salon-id-token';

export interface SalonFixture {
  account: LineAccountRow;
  member: StaffRow;
  friend: FriendRow;
  staffId: string;
  menuId: string;
}

let seq = 0;

/** JST で今日から days 日後の YYYY-MM-DD */
export function jstDay(days: number): string {
  return new Date(Date.now() + 9 * 3600_000 + days * 86400_000).toISOString().slice(0, 10);
}

/** JST の日付と HH:MM を UTC の ISO に */
export function jstToUtc(date: string, hhmm: string): string {
  return new Date(`${date}T${hhmm}:00+09:00`).toISOString();
}

export async function insertSalonStaff(accountId: string, values: { name?: string; designationOptional?: number; sortOrder?: number } = {}): Promise<string> {
  const id = crypto.randomUUID();
  const n = ++seq;
  await testDb().run(sql`
    INSERT INTO staff (id, line_account_id, name, display_name, sort_order, is_designation_optional)
    VALUES (${id}, ${accountId}, ${values.name ?? `stylist${n}`}, ${`担当${n}`}, ${values.sortOrder ?? n}, ${values.designationOptional ?? 0})`);
  return id;
}

export async function insertMenu(accountId: string, values: { duration?: number; buffer?: number; price?: number; autoTagId?: string | null } = {}): Promise<string> {
  const id = crypto.randomUUID();
  await testDb().run(sql`
    INSERT INTO menus (id, line_account_id, name, duration_minutes, buffer_after_minutes, base_price, auto_tag_id)
    VALUES (${id}, ${accountId}, ${`カット${++seq}`}, ${values.duration ?? 60}, ${values.buffer ?? 0}, ${values.price ?? 5000}, ${values.autoTagId ?? null})`);
  return id;
}

export async function offerMenu(staffId: string, menuId: string): Promise<void> {
  await testDb().run(sql`INSERT INTO staff_menus (staff_id, menu_id, is_offered) VALUES (${staffId}, ${menuId}, 1)`);
}

/** 全曜日 09:00〜18:00 */
export async function openEveryDay(staffId: string): Promise<void> {
  for (let weekday = 0; weekday < 7; weekday++) {
    await testDb().run(sql`
      INSERT INTO staff_availability_rules (id, staff_id, weekday, start_time, end_time)
      VALUES (${crypto.randomUUID()}, ${staffId}, ${weekday}, '09:00', '18:00')`);
  }
}

/** 予約を受けられる一式 */
export async function salonFixture(role: 'owner' | 'admin' | 'staff' = 'staff'): Promise<SalonFixture> {
  const account = await createLineAccount({ liffId: LIFF_ID, loginChannelId: '1000000001' });
  const member = await createStaffMember({ role });
  const friend = await createFriend({ lineAccountId: account.id, isFollowing: 1 });
  const staffId = await insertSalonStaff(account.id);
  const menuId = await insertMenu(account.id);
  await offerMenu(staffId, menuId);
  await openEveryDay(staffId);
  return { account, member, friend, staffId, menuId };
}

export async function insertBooking(
  f: Pick<SalonFixture, 'account' | 'friend' | 'staffId' | 'menuId'>,
  values: { status?: string; startsAt?: string; requestedAt?: string; durationMinutes?: number } = {},
): Promise<string> {
  const id = crypto.randomUUID();
  const startsAt = values.startsAt ?? jstToUtc(jstDay(2), '10:00');
  const endsAt = new Date(new Date(startsAt).getTime() + (values.durationMinutes ?? 60) * 60_000).toISOString();
  await testDb().run(sql`
    INSERT INTO bookings (id, line_account_id, friend_id, staff_id, menu_id, starts_at, ends_at, block_ends_at,
                          status, price_at_booking, requested_at)
    VALUES (${id}, ${f.account.id}, ${f.friend.id}, ${f.staffId}, ${f.menuId}, ${startsAt}, ${endsAt}, ${endsAt},
            ${values.status ?? 'requested'}, 5000, ${values.requestedAt ?? new Date().toISOString()})`);
  return id;
}

export async function rows<T = Record<string, unknown>>(query: ReturnType<typeof sql>): Promise<T[]> {
  return testDb().all<T>(query);
}

export function adminPath(path: string, accountId: string): string {
  return `${path}${path.includes('?') ? '&' : '?'}account_id=${accountId}`;
}
