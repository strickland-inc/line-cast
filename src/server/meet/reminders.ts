// cron の Meet 個別相談のリマインダ送信。
// sendAndLog で直接送るので、同時に2本走ると messages_log が2行になる。そのため
// 送る前に retry_count の条件付き UPDATE で行を確保し、1本だけが送る。retry key は行の id。
// 確保のあと送る前に落ちたら、行は pending のまま残り、次の回に同じ retry key で送り直す（LINE が 24 時間まとめる）。
import { db, sql } from 'void/db';
import { pushToFriend } from '../booking/push';
import { jobClientForAccount, type JobContext } from '../jobs/context';
import { renderMeetReminderText, type MeetReminderKind } from './consultations';

const MAX_RETRY = 3;
const BATCH = 100;

interface DueReminder {
  id: string;
  kind: MeetReminderKind;
  retry_count: number;
  status: string;
  starts_at: string;
  meet_url: string;
  friend_id: string;
  line_user_id: string;
  line_account_id: string;
  channel_access_token: string;
}

export async function processDueMeetConsultationReminders(ctx: JobContext): Promise<{ sent: number; failed: number }> {
  const nowIso = ctx.now.toISOString();
  const due = await db.all<DueReminder>(sql`
    SELECT r.id, r.kind, r.retry_count, r.status, c.starts_at, c.meet_url,
           f.id AS friend_id, f.line_user_id, la.id AS line_account_id, la.channel_access_token
      FROM meet_consultation_reminders r
      INNER JOIN meet_consultations c ON c.id = r.consultation_id
      INNER JOIN friends f ON f.id = c.friend_id
      INNER JOIN line_accounts la ON la.id = f.line_account_id
     WHERE r.status IN ('pending','failed')
       AND r.retry_count < ${MAX_RETRY}
       AND r.scheduled_at <= ${nowIso}
       AND c.status = 'confirmed'
       AND c.starts_at > ${nowIso}
       AND f.is_following = 1
       AND la.is_active = 1
     ORDER BY r.scheduled_at ASC
     LIMIT ${BATCH}`);

  let sent = 0;
  let failed = 0;
  for (const row of due) {
    const claimed = await db.run(sql`
      UPDATE meet_consultation_reminders
         SET retry_count = retry_count + 1, updated_at = ${nowIso}
       WHERE id = ${row.id} AND retry_count = ${row.retry_count} AND status IN ('pending','failed')`);
    if ((claimed.meta?.changes ?? 0) === 0) continue;
    try {
      await pushToFriend(
        { id: row.friend_id, lineUserId: row.line_user_id, lineAccountId: row.line_account_id },
        [{ type: 'text', text: renderMeetReminderText(row.kind, row.starts_at, row.meet_url) }],
        {
          source: 'meet',
          deliveryType: 'push',
          retryKey: row.id,
          client: jobClientForAccount(ctx, { id: row.line_account_id, channelAccessToken: row.channel_access_token }),
        },
      );
      await db.run(sql`
        UPDATE meet_consultation_reminders
           SET status = 'sent', sent_at = ${nowIso}, last_error = NULL, updated_at = ${nowIso}
         WHERE id = ${row.id}`);
      sent += 1;
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 1000);
      await db.run(sql`
        UPDATE meet_consultation_reminders SET status = 'failed', last_error = ${message}, updated_at = ${nowIso}
         WHERE id = ${row.id}`);
      ctx.logger.warn(`[meet] reminder ${row.id} failed`, error);
      failed += 1;
    }
  }
  if (sent + failed > 0) ctx.logger.info(`[meet] reminders sent=${sent} failed=${failed}`);
  return { sent, failed };
}
