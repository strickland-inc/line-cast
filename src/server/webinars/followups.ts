// ウェビナーの自動追客（5 分ごと）。
// webinar_followup_configs.is_active = 1 のウェビナーだけ。enabled_at（段階系は stage_enabled_at を優先）より前のリードは対象外。
// 各候補は 50 件まで。
//
// | 種類 | 表 | 再試行 |
// | after_30m / after_24h | webinar_followups | failed は毎回選び直す（回数の上限なし） |
// | picker_no_registration、registered_no_show、submitted_no_booking_30m / _24h | webinar_journey_followups | 同じ種類の行があれば対象外（失敗は再試行しない） |
//
// 送信は pushToFriend（sendAndLog）で直接。retry key は行の retry_key。
// 行を取らずに送ると、cron が重なったときに2本とも送りうる（LINE の retry key で弾かれても2回記録される）。
// そのため last_error に `claimed:<ミリ秒>` を条件付き UPDATE で書いて行を取る。
// 取ったまま落ちた行は CLAIM_LEASE_MS の後に取り直せる。
import { db, sql } from 'void/db';
import type { JobContext } from '../jobs/context';
import { jstNow } from '../time';
import { liffIdForAccount, pushWebinarMessage } from './notify';

const CLAIM_LEASE_MS = 10 * 60_000;

export type CtaFollowupKind = 'after_30m' | 'after_24h';
export type JourneyFollowupKind =
  | 'picker_no_registration'
  | 'registered_no_show'
  | 'submitted_no_booking_30m'
  | 'submitted_no_booking_24h';

// ─── 文面 ──────────────────────────────────────────────────────────────────
// 直書きの文面（line-harness-oss と同じ。特定の商材向け。「AI導入診断」「21分・カメラ／マイクOFF」「15分枠」）。
// 動作を同じにするため一字一句そのまま持つ。設定に出すなら、ここだけを差し替える。
export const WEBINAR_FOLLOWUP_TEXTS = {
  after_30m: (url: string) =>
    `ライブをご覧いただきありがとうございます🙌\n\n御社にAIを導入するなら、どの業務から始めると効果が出るかを15分で整理します。\n\n年商・予算感・AIで改善したいことの3項目だけです。送信後、空いている15分枠を選べます👇\n${url}\n\n※15分・無料／オンライン`,
  after_24h: (url: string) =>
    `昨日のライブでご案内した「あなたの会社へのAI導入相談」は、まだ入力途中でも続きから進められます。\n\n年商・予算感・改善したいことの3項目を送ると、相談日時を選べます👇\n${url}\n\n※こちらが最後のご案内です。`,
  picker_no_registration: (title: string, pickerUrl: string) =>
    `先ほど「${title}」のライブページを開いてくださった方へ🙌\n\n` +
    `30分間隔の中から都合のよい回を1つ選ぶだけです。` +
    `開始5分前に専用の入場リンクがLINEへ届きます。\n\n` +
    `参加する回を選ぶ👇\n${pickerUrl}\n\n` +
    `※21分・カメラ／マイクOFFで参加できます。`,
  registered_no_show: (title: string, pickerUrl: string) =>
    `ご予約いただいた「${title}」に間に合わなかった場合は、` +
    `次の回へ無料で選び直せます🙌\n\n` +
    `24時間・30分間隔で開催しています。都合のよい回はこちらからどうぞ👇\n` +
    `${pickerUrl}\n\n※21分・カメラ／マイクOFFで参加できます。`,
  submitted_no_booking_30m: (bookingUrl: string | null) =>
    `AI導入診断へのご回答ありがとうございます🙌\n\n` +
    `回答の送信は完了しています。最後に、空いている15分枠を1つ選ぶと` +
    `個別相談の予約が確定します👇\n${bookingUrl ?? ''}\n\n` +
    `御社の年商・ご予算・改善したい業務に合わせて、導入の順番を整理します。`,
  submitted_no_booking_24h: (bookingUrl: string | null) =>
    `昨日ご回答いただいたAI導入診断は、相談日時の選択だけが未完了です。\n\n` +
    `空いている15分枠を1つ選ぶと予約完了です👇\n${bookingUrl ?? ''}\n\n` +
    `※すでに別の方法で日程が決まっている場合は対応不要です。こちらが最後のご案内です。`,
} as const;

export function buildJourneyFollowupText(kind: JourneyFollowupKind, title: string, pickerUrl: string, bookingUrl: string | null): string {
  switch (kind) {
    case 'picker_no_registration':
      return WEBINAR_FOLLOWUP_TEXTS.picker_no_registration(title, pickerUrl);
    case 'registered_no_show':
      return WEBINAR_FOLLOWUP_TEXTS.registered_no_show(title, pickerUrl);
    case 'submitted_no_booking_30m':
      return WEBINAR_FOLLOWUP_TEXTS.submitted_no_booking_30m(bookingUrl);
    case 'submitted_no_booking_24h':
      return WEBINAR_FOLLOWUP_TEXTS.submitted_no_booking_24h(bookingUrl);
  }
}

const formUrl = (liffId: string, formId: string) =>
  `https://liff.line.me/${liffId}/?page=form&id=${encodeURIComponent(formId)}&liffId=${liffId}`;
const pickerUrl = (liffId: string, slug: string) =>
  `https://liff.line.me/${liffId}/?page=webinar&slug=${encodeURIComponent(slug)}&liffId=${liffId}`;

// ─── 候補 ──────────────────────────────────────────────────────────────────

interface CtaCandidate {
  webinar_id: string;
  account_id: string | null;
  friend_id: string;
  slug: string;
  form_id: string;
}

interface JourneyCandidate {
  webinar_id: string;
  account_id: string | null;
  friend_id: string;
  slug: string;
  title: string;
  booking_url: string | null;
}

async function ctaCandidates(kind: CtaFollowupKind, cutoff: string): Promise<CtaCandidate[]> {
  const delay = sql.raw(kind === 'after_30m' ? 'cfg.first_delay_minutes' : 'cfg.second_delay_minutes');
  return db.all<CtaCandidate>(sql`
    WITH clicks AS (
      SELECT v.webinar_id, v.friend_id, MIN(v.cta_clicked_at) AS cta_clicked_at
        FROM webinar_viewers v
        JOIN webinar_followup_configs click_cfg ON click_cfg.webinar_id = v.webinar_id AND click_cfg.is_active = 1
       WHERE v.cta_clicked_at IS NOT NULL AND datetime(v.cta_clicked_at) >= datetime(click_cfg.enabled_at)
       GROUP BY v.webinar_id, v.friend_id
    )
    SELECT w.id AS webinar_id, w.account_id, c.friend_id, w.slug,
           (SELECT wc.form_id FROM webinar_ctas wc WHERE wc.webinar_id = w.id AND wc.form_id IS NOT NULL
             ORDER BY wc.at_seconds ASC LIMIT 1) AS form_id
      FROM clicks c
      JOIN webinars w ON w.id = c.webinar_id
      JOIN friends f ON f.id = c.friend_id AND f.is_following = 1
      JOIN webinar_followup_configs cfg ON cfg.webinar_id = w.id AND cfg.is_active = 1
     WHERE datetime(c.cta_clicked_at) >= datetime(cfg.enabled_at)
       AND datetime(c.cta_clicked_at, '+' || ${delay} || ' minutes') <= datetime(${cutoff})
       AND NOT EXISTS (
         SELECT 1 FROM form_submissions fs JOIN webinar_ctas wc ON wc.form_id = fs.form_id
          WHERE wc.webinar_id = w.id AND fs.friend_id = c.friend_id AND datetime(fs.created_at) >= datetime(c.cta_clicked_at))
       AND NOT EXISTS (
         SELECT 1 FROM webinar_followups wf
          WHERE wf.webinar_id = w.id AND wf.friend_id = c.friend_id AND wf.kind = ${kind} AND wf.status = 'sent')
       AND EXISTS (SELECT 1 FROM webinar_ctas wc WHERE wc.webinar_id = w.id AND wc.form_id IS NOT NULL)
     ORDER BY datetime(c.cta_clicked_at) ASC
     LIMIT 50`);
}

async function journeyCandidates(kind: JourneyFollowupKind, cutoff: string): Promise<JourneyCandidate[]> {
  if (kind === 'picker_no_registration') {
    return db.all<JourneyCandidate>(sql`
      SELECT w.id AS webinar_id, w.account_id, p.friend_id, w.slug, w.title, cfg.booking_url
        FROM webinar_picker_opens p
        JOIN webinars w ON w.id = p.webinar_id
        JOIN webinar_followup_configs cfg ON cfg.webinar_id = w.id AND cfg.is_active = 1
       WHERE datetime(p.opened_at) >= datetime(COALESCE(cfg.stage_enabled_at, cfg.enabled_at))
         AND datetime(p.opened_at, '+' || cfg.picker_delay_minutes || ' minutes') <= datetime(${cutoff})
         AND NOT EXISTS (SELECT 1 FROM webinar_registrations r
                          WHERE r.webinar_id = p.webinar_id AND r.friend_id = p.friend_id AND datetime(r.created_at) >= datetime(p.opened_at))
         AND NOT EXISTS (SELECT 1 FROM webinar_viewers v WHERE v.webinar_id = p.webinar_id AND v.friend_id = p.friend_id)
         AND NOT EXISTS (SELECT 1 FROM webinar_journey_followups jf
                          WHERE jf.webinar_id = p.webinar_id AND jf.friend_id = p.friend_id AND jf.kind = ${kind})
       ORDER BY datetime(p.opened_at) ASC
       LIMIT 50`);
  }
  if (kind === 'registered_no_show') {
    return db.all<JourneyCandidate>(sql`
      WITH missed AS (
        SELECT r.webinar_id, r.friend_id, MAX(r.session_start_at) AS missed_session_at
          FROM webinar_registrations r
          JOIN webinar_followup_configs cfg ON cfg.webinar_id = r.webinar_id AND cfg.is_active = 1
         WHERE datetime(r.created_at) >= datetime(COALESCE(cfg.stage_enabled_at, cfg.enabled_at))
           AND r.session_start_at + (cfg.no_show_delay_minutes * 60) <= unixepoch(${cutoff})
           AND NOT EXISTS (SELECT 1 FROM webinar_viewers v
                            WHERE v.webinar_id = r.webinar_id AND v.friend_id = r.friend_id AND v.session_start_at = r.session_start_at)
           AND NOT EXISTS (SELECT 1 FROM webinar_registrations future
                            WHERE future.webinar_id = r.webinar_id AND future.friend_id = r.friend_id
                              AND future.session_start_at > unixepoch(${cutoff}))
         GROUP BY r.webinar_id, r.friend_id
      )
      SELECT w.id AS webinar_id, w.account_id, m.friend_id, w.slug, w.title, cfg.booking_url
        FROM missed m
        JOIN webinars w ON w.id = m.webinar_id
        JOIN webinar_followup_configs cfg ON cfg.webinar_id = w.id AND cfg.is_active = 1
       WHERE NOT EXISTS (SELECT 1 FROM webinar_viewers v
                          WHERE v.webinar_id = m.webinar_id AND v.friend_id = m.friend_id
                            AND datetime(v.joined_at) >= datetime(COALESCE(cfg.stage_enabled_at, cfg.enabled_at)))
         AND NOT EXISTS (SELECT 1 FROM form_submissions fs JOIN webinar_ctas wc ON wc.form_id = fs.form_id
                          WHERE wc.webinar_id = m.webinar_id AND fs.friend_id = m.friend_id
                            AND datetime(fs.created_at) >= datetime(COALESCE(cfg.stage_enabled_at, cfg.enabled_at)))
         AND NOT EXISTS (SELECT 1 FROM webinar_journey_followups jf
                          WHERE jf.webinar_id = m.webinar_id AND jf.friend_id = m.friend_id AND jf.kind = ${kind})
       ORDER BY m.missed_session_at ASC
       LIMIT 50`);
  }
  const delay = sql.raw(kind === 'submitted_no_booking_30m' ? 'cfg.booking_delay_minutes' : 'cfg.booking_second_delay_minutes');
  const needsFirst =
    kind === 'submitted_no_booking_24h'
      ? sql`AND EXISTS (SELECT 1 FROM webinar_journey_followups first_jf
                         WHERE first_jf.webinar_id = s.webinar_id AND first_jf.friend_id = s.friend_id
                           AND first_jf.kind = 'submitted_no_booking_30m' AND first_jf.status = 'sent')`
      : sql``;
  return db.all<JourneyCandidate>(sql`
    WITH submissions AS (
      SELECT wc.webinar_id, fs.friend_id, MIN(fs.created_at) AS submitted_at
        FROM form_submissions fs
        JOIN webinar_ctas wc ON wc.form_id = fs.form_id
        JOIN webinar_followup_configs cfg ON cfg.webinar_id = wc.webinar_id AND cfg.is_active = 1
       WHERE fs.friend_id IS NOT NULL AND datetime(fs.created_at) >= datetime(COALESCE(cfg.stage_enabled_at, cfg.enabled_at))
       GROUP BY wc.webinar_id, fs.friend_id
    )
    SELECT w.id AS webinar_id, w.account_id, s.friend_id, w.slug, w.title, cfg.booking_url
      FROM submissions s
      JOIN webinars w ON w.id = s.webinar_id
      JOIN webinar_followup_configs cfg ON cfg.webinar_id = w.id AND cfg.is_active = 1
     WHERE cfg.booking_menu_id IS NOT NULL AND cfg.booking_url IS NOT NULL
       AND datetime(s.submitted_at, '+' || ${delay} || ' minutes') <= datetime(${cutoff})
       AND NOT EXISTS (SELECT 1 FROM bookings b
                        WHERE b.friend_id = s.friend_id AND b.menu_id = cfg.booking_menu_id
                          AND b.status IN ('requested', 'confirmed', 'completed') AND datetime(b.created_at) >= datetime(s.submitted_at))
       AND NOT EXISTS (SELECT 1 FROM meet_consultations mc
                        WHERE mc.friend_id = s.friend_id AND mc.status IN ('confirmed', 'completed')
                          AND datetime(mc.created_at) >= datetime(s.submitted_at))
       AND NOT EXISTS (SELECT 1 FROM webinar_journey_followups jf
                        WHERE jf.webinar_id = s.webinar_id AND jf.friend_id = s.friend_id AND jf.kind = ${kind})
       ${needsFirst}
     ORDER BY datetime(s.submitted_at) ASC
     LIMIT 50`);
}

// ─── 行の用意と取り合い ────────────────────────────────────────────────────

type Table = 'webinar_followups' | 'webinar_journey_followups';
interface FollowupRow {
  id: string;
  retry_key: string;
  status: string;
}

async function getOrCreateRow(table: Table, webinarId: string, friendId: string, kind: string): Promise<FollowupRow> {
  const t = sql.raw(table);
  const now = jstNow();
  await db.run(sql`
    INSERT OR IGNORE INTO ${t} (id, webinar_id, friend_id, kind, retry_key, status, created_at, updated_at)
    VALUES (${crypto.randomUUID()}, ${webinarId}, ${friendId}, ${kind}, ${crypto.randomUUID()}, 'pending', ${now}, ${now})`);
  return (await db.get<FollowupRow>(sql`
    SELECT id, retry_key, status FROM ${t} WHERE webinar_id = ${webinarId} AND friend_id = ${friendId} AND kind = ${kind}`))!;
}

/** last_error に印を書いて行を取る。取れなければ（ほかの cron が送っている）false */
async function claimRow(table: Table, id: string, nowMs: number): Promise<boolean> {
  const t = sql.raw(table);
  const result = await db.run(sql`
    UPDATE ${t} SET last_error = ${`claimed:${nowMs}`}
     WHERE id = ${id} AND status <> 'sent' AND status <> 'skipped'
       AND (last_error IS NULL OR last_error NOT LIKE 'claimed:%'
            OR CAST(substr(last_error, 9) AS INTEGER) < ${nowMs - CLAIM_LEASE_MS})`);
  return (result.meta?.changes ?? 0) > 0;
}

async function finishRow(table: Table, id: string, status: 'sent' | 'failed' | 'skipped', lastError: string | null): Promise<void> {
  const t = sql.raw(table);
  const now = jstNow();
  if (status === 'sent') {
    await db.run(sql`UPDATE ${t} SET status = 'sent', sent_at = ${now}, last_error = NULL, updated_at = ${now} WHERE id = ${id}`);
  } else {
    await db.run(sql`UPDATE ${t} SET status = ${status}, last_error = ${lastError}, updated_at = ${now} WHERE id = ${id}`);
  }
}

interface FriendTarget {
  id: string;
  line_user_id: string;
  line_account_id: string | null;
  is_following: number;
}

async function deliver(
  ctx: JobContext,
  table: Table,
  candidate: { webinar_id: string; friend_id: string; account_id: string | null },
  kind: string,
  render: (liffId: string) => string,
  notFollowingStatus: 'failed' | 'skipped',
): Promise<'sent' | 'failed' | 'skip'> {
  const row = await getOrCreateRow(table, candidate.webinar_id, candidate.friend_id, kind);
  if (row.status === 'sent' || row.status === 'skipped') return 'skip';
  if (!(await claimRow(table, row.id, ctx.now.getTime()))) return 'skip';
  try {
    const friend = await db.get<FriendTarget>(sql`
      SELECT id, line_user_id, line_account_id, is_following FROM friends WHERE id = ${candidate.friend_id}`);
    if (!friend?.is_following) {
      // 候補を選んでから送るまでにブロックされた。CTA の追客は failed（フォローし直せば選び直す）、段階系は skipped
      await finishRow(table, row.id, notFollowingStatus, 'not_following');
      return 'skip';
    }
    const liffId = await liffIdForAccount(candidate.account_id);
    if (!liffId) throw new Error('LIFF ID not configured');
    await pushWebinarMessage(friend, candidate.account_id, [{ type: 'text', text: render(liffId) }], row.retry_key, ctx.defaultLineClient);
    await finishRow(table, row.id, 'sent', null);
    return 'sent';
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await finishRow(table, row.id, 'failed', message.slice(0, 500));
    ctx.logger.error(`[webinar] followup ${kind} failed for ${candidate.webinar_id}/${candidate.friend_id}`, error);
    return 'failed';
  }
}

export async function processWebinarFollowups(ctx: JobContext): Promise<{ sent: number; failed: number }> {
  const cutoff = jstNow();
  let sent = 0;
  let failed = 0;
  const count = (result: 'sent' | 'failed' | 'skip') => {
    if (result === 'sent') sent++;
    if (result === 'failed') failed++;
  };
  // 送る前に全部の候補を選ぶ（24h が同じ回で送った 30m を見ないように）
  const ctaKinds = ['after_30m', 'after_24h'] as const;
  const journeyKinds = ['picker_no_registration', 'registered_no_show', 'submitted_no_booking_30m', 'submitted_no_booking_24h'] as const;
  const ctaDue = await Promise.all(ctaKinds.map(async (kind) => ({ kind, list: await ctaCandidates(kind, cutoff) })));
  const journeyDue = await Promise.all(journeyKinds.map(async (kind) => ({ kind, list: await journeyCandidates(kind, cutoff) })));
  for (const { kind, list } of ctaDue) {
    for (const candidate of list) {
      count(
        await deliver(ctx, 'webinar_followups', candidate, kind, (liffId) => WEBINAR_FOLLOWUP_TEXTS[kind](formUrl(liffId, candidate.form_id)), 'failed'),
      );
    }
  }
  for (const { kind, list } of journeyDue) {
    for (const candidate of list) {
      count(
        await deliver(
          ctx,
          'webinar_journey_followups',
          candidate,
          kind,
          (liffId) => buildJourneyFollowupText(kind, candidate.title, pickerUrl(liffId, candidate.slug), candidate.booking_url),
          'skipped',
        ),
      );
    }
  }
  if (sent + failed > 0) ctx.logger.info(`[webinar] followups sent=${sent} failed=${failed}`);
  return { sent, failed };
}
