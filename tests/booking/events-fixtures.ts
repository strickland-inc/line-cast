// イベント予約のテストのデータ。
import { eventBookingReminders, eventBookings, eventSlots, events } from '@schema';
import { createFriend, createLineAccount, createStaff, testDb } from '../helpers';
import { mockLiffTokens } from './helpers';

export const LIFF_ID = '2000000001-evtest';
export const FIXTURE_ID_TOKEN = 'id-token-friend';

export const hoursFromNow = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

export async function setupEventWorld() {
  const staff = await createStaff({ role: 'staff' });
  const account = await createLineAccount({ liffId: LIFF_ID, loginChannelId: '2000000001' });
  const other = await createLineAccount();
  const friend = await createFriend({ lineAccountId: account.id, isFollowing: 1 });
  mockLiffTokens({ [FIXTURE_ID_TOKEN]: friend.lineUserId });
  return { staff, account, other, friend };
}

export async function insertEvent(values: Partial<typeof events.$inferInsert> & { lineAccountId: string }) {
  const [row] = await testDb()
    .insert(events)
    .values({ id: crypto.randomUUID(), name: 'Seminar', isPublished: 1, ...values })
    .returning();
  return row!;
}

export async function insertSlot(values: Partial<typeof eventSlots.$inferInsert> & { eventId: string }) {
  const [row] = await testDb()
    .insert(eventSlots)
    .values({ id: crypto.randomUUID(), startsAt: hoursFromNow(72), endsAt: hoursFromNow(74), ...values })
    .returning();
  return row!;
}

export async function insertBooking(
  values: Partial<typeof eventBookings.$inferInsert> & { lineAccountId: string; eventId: string; slotId: string; friendId: string },
) {
  const [row] = await testDb()
    .insert(eventBookings)
    .values({ id: crypto.randomUUID(), status: 'confirmed', requestedAt: new Date().toISOString(), ...values })
    .returning();
  return row!;
}

export async function insertReminder(values: Partial<typeof eventBookingReminders.$inferInsert> & { bookingId: string }) {
  const [row] = await testDb()
    .insert(eventBookingReminders)
    .values({ id: crypto.randomUUID(), kind: 'hours_before', scheduledAt: new Date(Date.now() - 60_000).toISOString(), ...values })
    .returning();
  return row!;
}
