// ウェビナーの LINE 送信: 予約の受付確認と、開始リマインド（cron）。
// pushToFriend（sendAndLog）で直接送り、messages_log に `source='webinar'`、`delivery_type='push'`（プロキシの記録と同じ数え方）で残す。
import { db, sql } from 'void/db';
import { env } from 'void/env';
import { pushToFriend } from '../booking/push';
import type { JobContext } from '../jobs/context';
import { LineClient, type Message } from '../line';
import { jstNow } from '../time';

export const WEBINAR_LOG_SOURCE = 'webinar';
const REMINDER_LEAD_SECONDS = 300;

export function buildWebinarUrl(liffId: string, slug: string, sessionStartAt: number): string {
  return `https://liff.line.me/${liffId}/?page=webinar&slug=${encodeURIComponent(slug)}&sessionStartAt=${sessionStartAt}&liffId=${liffId}`;
}

/** `5月3日(土) 9:30` の形（JST） */
export function formatJstDateTime(epochSeconds: number): string {
  const d = new Date((epochSeconds + 9 * 3600) * 1000);
  const days = ['日', '月', '火', '水', '木', '金', '土'];
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日(${days[d.getUTCDay()]}) ${d.getUTCHours()}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

/** env の LIFF_URL から LIFF ID を抜く（アカウントの liff_id が無いときの代わり） */
export function defaultLiffId(): string | null {
  return /liff\.line\.me\/([^/?]+)/.exec(env.LIFF_URL ?? '')?.[1] ?? null;
}

/** 送信元のアカウントの LIFF ID。アカウントに無ければ env の LIFF_URL の ID */
export async function liffIdForAccount(accountId: string | null): Promise<string | null> {
  if (accountId) {
    const row = await db.get<{ liff_id: string | null }>(sql`SELECT liff_id FROM line_accounts WHERE id = ${accountId}`);
    if (row?.liff_id) return row.liff_id;
  }
  return defaultLiffId();
}

interface FriendTarget {
  id: string;
  line_user_id: string;
  line_account_id: string | null;
  is_following: number;
}

async function loadFriend(friendId: string): Promise<FriendTarget | null> {
  return (
    (await db.get<FriendTarget>(sql`SELECT id, line_user_id, line_account_id, is_following FROM friends WHERE id = ${friendId}`)) ?? null
  );
}

/**
 * ウェビナーの送信。送信元はウェビナーのアカウント、無ければ友だちのアカウント。
 * どちらも無いときは env のトークン（cron では ctx.defaultLineClient）。
 */
export async function pushWebinarMessage(
  friend: FriendTarget,
  accountId: string | null,
  messages: Message[],
  retryKey: string,
  defaultClient?: LineClient,
): Promise<void> {
  const lineAccountId = accountId ?? friend.line_account_id;
  await pushToFriend({ id: friend.id, lineUserId: friend.line_user_id, lineAccountId }, messages, {
    source: WEBINAR_LOG_SOURCE,
    deliveryType: 'push',
    retryKey,
    lineAccountId,
    client: lineAccountId ? undefined : (defaultClient ?? new LineClient(env.LINE_CHANNEL_ACCESS_TOKEN)),
  });
}

/** 予約直後の受付確認。失敗しても予約は成り立つので、ログだけ残す。retry key は毎回の UUID */
export async function sendRegistrationConfirmation(
  webinar: { account_id: string | null; title: string; slug: string },
  friendId: string,
  sessionStartAt: number,
): Promise<void> {
  try {
    const friend = await loadFriend(friendId);
    if (!friend?.is_following) return;
    const liffId = await liffIdForAccount(webinar.account_id);
    if (!liffId) return;
    const text =
      `✅ ${formatJstDateTime(sessionStartAt)} の回で受付しました\n\n` +
      `「${webinar.title}」\n\n` +
      `専用の入場リンクです👇\n${buildWebinarUrl(liffId, webinar.slug, sessionStartAt)}\n\n` +
      `開始5分前にも同じリンクをお送りします。` +
      `閉じた後も何度でも開けます。`;
    await pushWebinarMessage(friend, webinar.account_id, [{ type: 'text', text }], crypto.randomUUID());
  } catch (error) {
    console.error('[webinar] registration confirmation failed', error);
  }
}

interface DueRegistration {
  id: string;
  friend_id: string;
  session_start_at: number;
  slug: string;
  title: string;
  account_id: string | null;
}

/**
 * 開始リマインド（5 分ごと）。開始 5 分前〜回の終わりまでの、未通知の予約に1回だけ送る。
 * 送ってから notified_at を書くと、cron が重なったときに2本とも送りうる（retry key で弾かれても2回記録される）。
 * そのため送る前に `notified_at IS NULL` の条件付き UPDATE で行を取り、失敗したら NULL に戻して次の回で再試行する。
 */
export async function processWebinarReminders(ctx: JobContext): Promise<{ sent: number; failed: number }> {
  const now = Math.floor(ctx.now.getTime() / 1000);
  const due = await db.all<DueRegistration>(sql`
    SELECT r.id, r.friend_id, r.session_start_at, w.slug, w.title, w.account_id
      FROM webinar_registrations r
      JOIN webinars w ON w.id = r.webinar_id
     WHERE r.notified_at IS NULL AND w.status = 'active'
       AND r.session_start_at <= ${now + REMINDER_LEAD_SECONDS}
       AND r.session_start_at + w.duration_seconds > ${now}
     ORDER BY r.session_start_at ASC
     LIMIT 100`);
  let sent = 0;
  let failed = 0;
  let attempted = 0;
  for (const reg of due) {
    try {
      const friend = await loadFriend(reg.friend_id);
      if (!friend?.is_following) {
        // ブロック中などは送らずに消化する（毎回積み直さない）
        await db.run(sql`UPDATE webinar_registrations SET notified_at = ${jstNow()} WHERE id = ${reg.id} AND notified_at IS NULL`);
        continue;
      }
      const liffId = await liffIdForAccount(reg.account_id);
      if (!liffId) {
        // 何も書かない。回が終わるまで毎回試す
        failed++;
        continue;
      }
      const claimedAt = jstNow();
      const claim = await db.run(sql`UPDATE webinar_registrations SET notified_at = ${claimedAt} WHERE id = ${reg.id} AND notified_at IS NULL`);
      if ((claim.meta?.changes ?? 0) === 0) continue;
      if (attempted++ > 0) await ctx.sleep(50 + Math.floor(Math.random() * 150));
      const head = reg.session_start_at - now > 60 ? '🔴 まもなくライブ配信が始まります' : '🔴 ライブ配信が始まりました';
      const text =
        `${head}\n\n「${reg.title}」\n${formatJstDateTime(reg.session_start_at)}〜\n\n` +
        `こちらから参加してください👇\n${buildWebinarUrl(liffId, reg.slug, reg.session_start_at)}` +
        `\n\n※この専用リンクは、閉じた後も何度でも開けます。`;
      try {
        await pushWebinarMessage(friend, reg.account_id, [{ type: 'text', text }], reg.id, ctx.defaultLineClient);
        sent++;
      } catch (error) {
        await db.run(sql`UPDATE webinar_registrations SET notified_at = NULL WHERE id = ${reg.id} AND notified_at = ${claimedAt}`);
        throw error;
      }
    } catch (error) {
      ctx.logger.error(`[webinar] reminder failed for ${reg.id}`, error);
      failed++;
    }
  }
  if (sent + failed > 0) ctx.logger.info(`[webinar] reminders sent=${sent} failed=${failed}`);
  return { sent, failed };
}
