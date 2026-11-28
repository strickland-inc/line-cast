// ウェビナーの CTA からの個別相談の予約。
// 1. 相談のメニューは webinar_followup_configs.booking_menu_id だけで決まる（URL や body で選ばせない）。
//    そのウェビナーの CTA フォームを本人が送っていなければ 403
// 2. スタッフはそのメニューを提供する先頭の1人。Google の連携が無ければ 503
// 3. 同じメニューの未来の予約があれば、confirmed で Meet の URL があればそれを返し、無ければ 409
// 4. 空き枠を計算し直し、confirmed で入れる（スタッフの重なりと、同じ友だち・メニューの未来の予約が無いときだけ）
// 5. Google に Meet つきの予定を作り、Meet のリマインダを登録する。失敗したら予約を cancelled に戻し、予定も消す
// 6. 確定の LINE を送る（retry key は予約 ID）。失敗しても予約は残す
import { db, sql } from 'void/db';
import { getAvailability } from '../booking/availability';
import {
  clientForConnection,
  getStaffCalendarConnection,
  googleCredentialsFromEnv,
  removeBookingFromGoogle,
  syncConfirmedBookingToGoogle,
  type GoogleCredentials,
} from '../calendar';
import { cancelMeetConsultation, registerMeetConsultation } from '../meet/consultations';
import { pushWebinarMessage } from './notify';

const JST_OFFSET_MS = 9 * 60 * 60_000;
const MIN_LEAD_TIME_MINUTES = 60;

export class WebinarConsultationError extends Error {
  constructor(
    readonly code: string,
    readonly status: 400 | 403 | 404 | 409 | 422 | 503,
  ) {
    super(code);
    this.name = 'WebinarConsultationError';
  }
}

interface ConsultationContext {
  bookingUrl: string | null;
  menuId: string;
  menuName: string;
  durationMinutes: number;
  bufferAfterMinutes: number;
  price: number;
  staffId: string;
  staffName: string;
  calendarReady: boolean;
}

export interface ConsultationInput {
  webinarId: string;
  accountId: string | null;
  friendId: string;
  now: Date;
  credentials?: GoogleCredentials;
}

async function loadContext(input: ConsultationInput, credentials: GoogleCredentials): Promise<ConsultationContext> {
  if (!input.accountId) throw new WebinarConsultationError('calendar_not_configured', 503);
  const config = await db.get<{ booking_menu_id: string | null; booking_url: string | null }>(sql`
    SELECT booking_menu_id, booking_url FROM webinar_followup_configs WHERE webinar_id = ${input.webinarId} AND is_active = 1`);
  if (!config?.booking_menu_id) throw new WebinarConsultationError('consultation_not_configured', 404);

  const submitted = await db.get<{ ok: number }>(sql`
    SELECT 1 AS ok FROM form_submissions fs
      INNER JOIN webinar_ctas wc ON wc.form_id = fs.form_id
     WHERE wc.webinar_id = ${input.webinarId} AND fs.friend_id = ${input.friendId}
     LIMIT 1`);
  if (!submitted) throw new WebinarConsultationError('form_required', 403);

  const offered = await db.get<{
    menu_id: string;
    menu_name: string;
    duration_minutes: number;
    buffer_after_minutes: number;
    price: number;
    staff_id: string;
    staff_name: string;
  }>(sql`
    SELECT m.id AS menu_id, m.name AS menu_name,
           COALESCE(sm.override_duration_minutes, m.duration_minutes) AS duration_minutes,
           m.buffer_after_minutes, COALESCE(sm.override_price, m.base_price) AS price,
           s.id AS staff_id, s.display_name AS staff_name
      FROM menus m
      INNER JOIN staff_menus sm ON sm.menu_id = m.id AND sm.is_offered = 1
      INNER JOIN staff s ON s.id = sm.staff_id
     WHERE m.id = ${config.booking_menu_id} AND m.line_account_id = ${input.accountId}
       AND m.is_active = 1 AND m.deleted_at IS NULL AND s.is_active = 1 AND s.deleted_at IS NULL
     ORDER BY s.is_designation_optional DESC, s.sort_order ASC, s.id ASC
     LIMIT 1`);
  if (!offered) throw new WebinarConsultationError('consultation_not_available', 404);

  const connection = await getStaffCalendarConnection(input.accountId, offered.staff_id);
  let calendarReady = false;
  if (connection) {
    if (connection.authType === 'service_account') {
      calendarReady = Boolean(credentials.serviceAccountEmail && credentials.serviceAccountPrivateKey);
    } else if (connection.authType === 'oauth') {
      calendarReady = Boolean(connection.refreshToken && credentials.oauthClientId && credentials.oauthClientSecret);
    } else {
      calendarReady = Boolean(connection.accessToken);
    }
  }
  return {
    bookingUrl: config.booking_url,
    menuId: offered.menu_id,
    menuName: offered.menu_name,
    durationMinutes: offered.duration_minutes,
    bufferAfterMinutes: offered.buffer_after_minutes,
    price: offered.price,
    staffId: offered.staff_id,
    staffName: offered.staff_name,
    calendarReady,
  };
}

async function findExistingBooking(friendId: string, menuId: string, now: Date) {
  const row = await db.get<{ id: string; status: string; starts_at: string; meet_url: string | null }>(sql`
    SELECT b.id, b.status, b.starts_at, mc.meet_url
      FROM bookings b
      LEFT JOIN meet_consultations mc ON mc.external_event_id = b.external_event_id AND mc.status = 'confirmed'
     WHERE b.friend_id = ${friendId} AND b.menu_id = ${menuId}
       AND b.status IN ('requested','confirmed') AND b.starts_at >= ${now.toISOString()}
     ORDER BY b.starts_at ASC LIMIT 1`);
  return row ? { bookingId: row.id, status: row.status, startsAt: row.starts_at, meetUrl: row.meet_url } : null;
}

/** 今日から 14 日分（JST） */
function jstDateRange(now: Date): { from: string; to: string } {
  const from = new Date(now.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);
  const end = new Date(`${from}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 13);
  return { from, to: end.toISOString().slice(0, 10) };
}

export async function getConsultationAvailability(input: ConsultationInput) {
  const credentials = input.credentials ?? googleCredentialsFromEnv();
  const context = await loadContext(input, credentials);
  const existingBooking = await findExistingBooking(input.friendId, context.menuId, input.now);
  const { from, to } = jstDateRange(input.now);
  const availability = await getAvailability({
    lineAccountId: input.accountId!,
    menuId: context.menuId,
    staffId: context.staffId,
    from,
    to,
    now: input.now,
    minLeadTimeMinutes: MIN_LEAD_TIME_MINUTES,
    credentials,
  });
  return {
    calendarReady: context.calendarReady,
    fallbackUrl: context.bookingUrl,
    menu: { id: context.menuId, name: context.menuName, durationMinutes: context.durationMinutes },
    staff: { id: context.staffId, name: context.staffName },
    slots: (availability.by_staff[0]?.slots ?? []).map((slot) => ({
      ...slot,
      startsAt: new Date(`${slot.date}T${slot.start}:00+09:00`).toISOString(),
    })),
    existingBooking,
  };
}

function renderConfirmationText(startsAt: string, meetUrl: string): string {
  const jst = new Date(new Date(startsAt).getTime() + JST_OFFSET_MS);
  const iso = jst.toISOString();
  const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
  const label = `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日（${weekdays[jst.getUTCDay()]}）${iso.slice(11, 16)}`;
  return `個別相談の日程が確定しました✅\n\n日時：${label}\nGoogle Meet：${meetUrl}\n\n前日と開始1時間前にも、このLINEへ参加リンクをお送りします。`;
}

export async function bookConsultation(input: ConsultationInput & { webinarTitle: string; startsAt: string }) {
  const credentials = input.credentials ?? googleCredentialsFromEnv();
  const context = await loadContext(input, credentials);
  if (!context.calendarReady) throw new WebinarConsultationError('calendar_not_configured', 503);

  const existing = await findExistingBooking(input.friendId, context.menuId, input.now);
  if (existing) {
    if (existing.status === 'confirmed' && existing.meetUrl) {
      const booking = await db.get<{ ends_at: string; external_event_id: string | null }>(sql`
        SELECT ends_at, external_event_id FROM bookings WHERE id = ${existing.bookingId}`);
      if (booking?.external_event_id) {
        return {
          bookingId: existing.bookingId,
          status: 'confirmed' as const,
          startsAt: existing.startsAt,
          endsAt: booking.ends_at,
          meetUrl: existing.meetUrl,
          externalEventId: booking.external_event_id,
          created: false,
        };
      }
    }
    throw new WebinarConsultationError('consultation_already_booked', 409);
  }

  const startsAt = new Date(input.startsAt);
  if (!Number.isFinite(startsAt.getTime()) || startsAt <= input.now) throw new WebinarConsultationError('invalid_starts_at', 422);
  const startJst = new Date(startsAt.getTime() + JST_OFFSET_MS).toISOString();
  const date = startJst.slice(0, 10);
  const time = startJst.slice(11, 16);
  const availability = await getAvailability({
    lineAccountId: input.accountId!,
    menuId: context.menuId,
    staffId: context.staffId,
    from: date,
    to: date,
    now: input.now,
    minLeadTimeMinutes: MIN_LEAD_TIME_MINUTES,
    credentials,
  });
  if (!availability.by_staff[0]?.slots.some((slot) => slot.date === date && slot.start === time)) {
    throw new WebinarConsultationError('slot_not_available', 409);
  }

  const endsAt = new Date(startsAt.getTime() + context.durationMinutes * 60_000);
  const blockEndsAt = new Date(endsAt.getTime() + context.bufferAfterMinutes * 60_000);
  const bookingId = crypto.randomUUID();
  const nowIso = input.now.toISOString();
  const startIso = startsAt.toISOString();
  const endIso = endsAt.toISOString();
  const blockIso = blockEndsAt.toISOString();
  const inserted = await db.run(sql`
    INSERT INTO bookings (id, line_account_id, friend_id, staff_id, menu_id, starts_at, ends_at, block_ends_at, status,
                          customer_note, price_at_booking, requested_at, decided_at)
    SELECT ${bookingId}, ${input.accountId}, ${input.friendId}, ${context.staffId}, ${context.menuId}, ${startIso}, ${endIso}, ${blockIso},
           'confirmed', ${`オートウェビナー「${input.webinarTitle}」CTAから即時予約`}, ${context.price}, ${nowIso}, ${nowIso}
     WHERE NOT EXISTS (SELECT 1 FROM bookings WHERE staff_id = ${context.staffId} AND status IN ('requested','confirmed')
                         AND starts_at < ${blockIso} AND block_ends_at > ${startIso})
       AND NOT EXISTS (SELECT 1 FROM bookings WHERE friend_id = ${input.friendId} AND menu_id = ${context.menuId}
                         AND status IN ('requested','confirmed') AND starts_at >= ${nowIso})`);
  if ((inserted.meta?.changes ?? 0) === 0) throw new WebinarConsultationError('slot_not_available', 409);

  let externalEventId: string | null = null;
  let meetUrl: string | null = null;
  try {
    const synced = await syncConfirmedBookingToGoogle(bookingId, { addGoogleMeet: true, credentials });
    if (synced.eventId) externalEventId = synced.eventId;
    if (!synced.synced || !synced.eventId || !synced.meetUrl) throw new Error('calendar_or_meet_not_created');
    meetUrl = synced.meetUrl;
    await registerMeetConsultation(
      {
        externalEventId: synced.eventId,
        friendId: input.friendId,
        title: `${input.webinarTitle}｜個別相談`,
        startsAt: startIso,
        endsAt: endIso,
        meetUrl,
      },
      input.now,
    );
  } catch (error) {
    await cleanupFailedProvisioning(input.accountId!, context.staffId, bookingId, externalEventId, input.now, credentials);
    await db.run(sql`
      UPDATE bookings SET status = 'cancelled', updated_at = strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours') WHERE id = ${bookingId}`);
    console.error('[webinar] consultation provisioning failed', error);
    throw new WebinarConsultationError('calendar_provisioning_failed', 503);
  }

  // LINE の失敗で確定済みの予定を取り消さない
  try {
    const friend = await db.get<{ id: string; line_user_id: string; line_account_id: string | null; is_following: number }>(sql`
      SELECT f.id, f.line_user_id, f.line_account_id, f.is_following FROM friends f
        INNER JOIN line_accounts la ON la.id = f.line_account_id
       WHERE f.id = ${input.friendId} AND f.is_following = 1 AND la.is_active = 1`);
    if (friend) {
      await pushWebinarMessage(friend, friend.line_account_id, [{ type: 'text', text: renderConfirmationText(startIso, meetUrl!) }], bookingId);
    }
  } catch (error) {
    console.error('[webinar] consultation confirmation LINE failed', error);
  }

  return {
    bookingId,
    status: 'confirmed' as const,
    startsAt: startIso,
    endsAt: endIso,
    meetUrl: meetUrl!,
    externalEventId: externalEventId!,
    created: true,
  };
}

/**
 * 作りかけを片付ける。「予定はできたが Meet の URL が無い」ときも Google に予定を残さないよう、
 * 予定の ID（予約 UUID のハイフン抜き）で直接消しにいく。
 */
async function cleanupFailedProvisioning(
  accountId: string,
  staffId: string,
  bookingId: string,
  externalEventId: string | null,
  now: Date,
  credentials: GoogleCredentials,
): Promise<void> {
  if (externalEventId) await cancelMeetConsultation(externalEventId, now).catch(() => false);
  try {
    const recorded = await db.get<{ external_event_id: string | null }>(sql`SELECT external_event_id FROM bookings WHERE id = ${bookingId}`);
    if (recorded?.external_event_id) {
      await removeBookingFromGoogle(bookingId, credentials);
      return;
    }
    const connection = await getStaffCalendarConnection(accountId, staffId);
    if (!connection) return;
    const client = await clientForConnection(connection, credentials);
    await client.deleteEvent(externalEventId ?? bookingId.replace(/-/g, '').toLowerCase());
  } catch {
    // 予定が作られていなければ 404 になる。片付けの失敗は予約の取り消しを止めない
  }
}
