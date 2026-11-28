// Google Meet の個別相談と、前日・1時間前のリマインダ。
// 相談は external_event_id（Google の予定の ID）で upsert する。送信は cron の processDueMeetConsultationReminders。
// 時刻はこのテーブルだけ UTC の ISO（Z）で持つ。
import { db, sql } from 'void/db';

export type MeetReminderKind = 'day_before' | 'hour_before';

export interface RegisterMeetConsultationInput {
  externalEventId: string;
  friendId: string;
  title: string;
  startsAt: string;
  endsAt: string;
  meetUrl: string;
}

export interface MeetReminderSchedule {
  kind: MeetReminderKind;
  scheduledAt: string;
}

/** 入力の誤り。ルートは文をそのまま 400 で返す（friend の誤りだけ 404） */
export class MeetConsultationInputError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 = 400,
  ) {
    super(message);
    this.name = 'MeetConsultationInputError';
  }
}

export const MEET_FRIEND_NOT_FOUND = 'friend not found or not following';
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const MEET_URL_RE = /^https:\/\/meet\.google\.com\/[a-z0-9-]+(?:[/?#].*)?$/i;

function parseDate(value: unknown, field: string): Date {
  const date = typeof value === 'string' ? new Date(value) : new Date(Number.NaN);
  if (!Number.isFinite(date.getTime())) throw new MeetConsultationInputError(`${field} must be a valid ISO datetime`);
  return date;
}

function requireText(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new MeetConsultationInputError(`${field} is required`);
  return value;
}

/**
 * リマインダの予定。前日は開始の 24 時間前（過ぎていれば今）、1時間前は開始の 1 時間前（同）。
 * 開始まで1時間以内なら、2通を同時に送らないよう前日の分を作らない。
 */
export function calculateMeetReminderSchedule(startsAt: string, now: Date): MeetReminderSchedule[] {
  const startMs = parseDate(startsAt, 'startsAt').getTime();
  const nowMs = now.getTime();
  if (startMs <= nowMs) return [];
  const out: MeetReminderSchedule[] = [];
  if (startMs - nowMs > HOUR_MS) {
    out.push({ kind: 'day_before', scheduledAt: new Date(Math.max(startMs - DAY_MS, nowMs)).toISOString() });
  }
  out.push({ kind: 'hour_before', scheduledAt: new Date(Math.max(startMs - HOUR_MS, nowMs)).toISOString() });
  return out;
}

export function renderMeetReminderText(kind: MeetReminderKind, startsAt: string, meetUrl: string): string {
  const jst = new Date(parseDate(startsAt, 'startsAt').getTime() + 9 * HOUR_MS);
  const iso = jst.toISOString();
  const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
  const label = `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日（${weekdays[jst.getUTCDay()]}）${iso.slice(11, 16)}`;
  const lead = kind === 'day_before' ? `明日${label}から` : `本日${label}から（開始約1時間前）`;
  return `【個別相談リマインド】\n${lead}、Google Meetで個別相談を予定しています。\n\nお時間になりましたら、こちらからご参加ください。\n${meetUrl}\n\nよろしくお願いいたします！`;
}

/** 個別相談を登録する。同じ external_event_id があれば更新し、日程が変われば送信の予定を作り直す */
export async function registerMeetConsultation(
  input: Partial<Record<keyof RegisterMeetConsultationInput, unknown>>,
  now: Date = new Date(),
): Promise<{ id: string; reminders: MeetReminderSchedule[] }> {
  const externalEventId = requireText(input.externalEventId, 'externalEventId');
  const friendId = requireText(input.friendId, 'friendId');
  const title = requireText(input.title, 'title');
  const meetUrl = typeof input.meetUrl === 'string' ? input.meetUrl : '';
  if (!MEET_URL_RE.test(meetUrl)) throw new MeetConsultationInputError('meetUrl must be a Google Meet URL');
  const start = parseDate(input.startsAt, 'startsAt');
  const end = parseDate(input.endsAt, 'endsAt');
  if (end.getTime() <= start.getTime()) throw new MeetConsultationInputError('endsAt must be after startsAt');
  if (start.getTime() <= now.getTime()) throw new MeetConsultationInputError('startsAt must be in the future');

  const friend = await db.get<{ id: string }>(sql`SELECT id FROM friends WHERE id = ${friendId} AND is_following = 1`);
  if (!friend) throw new MeetConsultationInputError(MEET_FRIEND_NOT_FOUND, 404);

  const existing = await db.get<{ id: string; friend_id: string; starts_at: string; ends_at: string; meet_url: string }>(sql`
    SELECT id, friend_id, starts_at, ends_at, meet_url FROM meet_consultations WHERE external_event_id = ${externalEventId}`);
  const consultationId = existing?.id ?? crypto.randomUUID();
  const startsAt = start.toISOString();
  const endsAt = end.toISOString();
  const changed = Boolean(
    existing &&
      (existing.friend_id !== friendId || existing.starts_at !== startsAt || existing.ends_at !== endsAt || existing.meet_url !== meetUrl),
  );
  const nowIso = now.toISOString();

  await db.run(sql`
    INSERT INTO meet_consultations
      (id, external_event_id, friend_id, title, starts_at, ends_at, meet_url, status, created_at, updated_at)
    VALUES (${consultationId}, ${externalEventId}, ${friendId}, ${title}, ${startsAt}, ${endsAt}, ${meetUrl}, 'confirmed', ${nowIso}, ${nowIso})
    ON CONFLICT(external_event_id) DO UPDATE SET
      friend_id = excluded.friend_id, title = excluded.title, starts_at = excluded.starts_at,
      ends_at = excluded.ends_at, meet_url = excluded.meet_url, status = 'confirmed', updated_at = excluded.updated_at`);

  const schedules = calculateMeetReminderSchedule(startsAt, now);
  for (const item of schedules) {
    const reminder = await db.get<{ id: string; status: string }>(sql`
      SELECT id, status FROM meet_consultation_reminders WHERE consultation_id = ${consultationId} AND kind = ${item.kind}`);
    if (!reminder) {
      await db.run(sql`
        INSERT INTO meet_consultation_reminders (id, consultation_id, kind, scheduled_at, status, retry_count, created_at, updated_at)
        VALUES (${crypto.randomUUID()}, ${consultationId}, ${item.kind}, ${item.scheduledAt}, 'pending', 0, ${nowIso}, ${nowIso})`);
    } else if (changed || reminder.status === 'cancelled') {
      await db.run(sql`
        UPDATE meet_consultation_reminders
           SET scheduled_at = ${item.scheduledAt}, status = 'pending', retry_count = 0, sent_at = NULL, last_error = NULL, updated_at = ${nowIso}
         WHERE id = ${reminder.id}`);
    }
  }
  // 直前への日程変更などで要らなくなった種類は送らない
  const expected = new Set(schedules.map((s) => s.kind));
  for (const kind of ['day_before', 'hour_before'] as const) {
    if (expected.has(kind)) continue;
    await db.run(sql`
      UPDATE meet_consultation_reminders SET status = 'cancelled', updated_at = ${nowIso}
       WHERE consultation_id = ${consultationId} AND kind = ${kind} AND status IN ('pending','failed')`);
  }
  return { id: consultationId, reminders: schedules };
}

/** 個別相談を取り消す（物理削除しない）。無ければ false */
export async function cancelMeetConsultation(externalEventId: string, now: Date = new Date()): Promise<boolean> {
  const row = await db.get<{ id: string }>(sql`SELECT id FROM meet_consultations WHERE external_event_id = ${externalEventId}`);
  if (!row) return false;
  const nowIso = now.toISOString();
  await db.run(sql`UPDATE meet_consultations SET status = 'cancelled', updated_at = ${nowIso} WHERE id = ${row.id}`);
  await db.run(sql`
    UPDATE meet_consultation_reminders SET status = 'cancelled', updated_at = ${nowIso}
     WHERE consultation_id = ${row.id} AND status IN ('pending','failed')`);
  return true;
}

export const MEET_CONSULTATION_STATUSES = ['confirmed', 'cancelled', 'completed', 'all'] as const;
export type MeetConsultationStatusFilter = (typeof MEET_CONSULTATION_STATUSES)[number];

/** 一覧（`starts_at` の昇順、件数の上限なし） */
export async function listMeetConsultations(status: MeetConsultationStatusFilter): Promise<Record<string, unknown>[]> {
  return db.all<Record<string, unknown>>(sql`
    SELECT c.id, c.external_event_id, c.friend_id, c.title, c.starts_at, c.ends_at,
           c.meet_url, c.status, c.created_at, c.updated_at, f.display_name,
           SUM(CASE WHEN r.status = 'pending' THEN 1 ELSE 0 END) AS pending_reminders,
           SUM(CASE WHEN r.status = 'sent' THEN 1 ELSE 0 END) AS sent_reminders,
           SUM(CASE WHEN r.status = 'failed' THEN 1 ELSE 0 END) AS failed_reminders
      FROM meet_consultations c
      INNER JOIN friends f ON f.id = c.friend_id
      LEFT JOIN meet_consultation_reminders r ON r.consultation_id = c.id
     WHERE (${status} = 'all' OR c.status = ${status})
     GROUP BY c.id
     ORDER BY c.starts_at ASC`);
}
