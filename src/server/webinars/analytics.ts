// GET /api/webinars/:id/analytics の集計。
// 視聴完了は長さの 90%。参加者は 200 人まで。
import { db, sql } from 'void/db';

type Row = Record<string, unknown>;
const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v ?? 0) || 0);

async function sessionStats(id: string) {
  return db.all<Row>(sql`
    SELECT session_start_at, COUNT(*) AS viewers,
           CAST(AVG(last_position_seconds) AS INTEGER) AS avg_watched_seconds,
           SUM(CASE WHEN cta_clicked_at IS NOT NULL THEN 1 ELSE 0 END) AS cta_clicks
      FROM webinar_viewers WHERE webinar_id = ${id}
     GROUP BY session_start_at ORDER BY session_start_at DESC`);
}

/** 離脱の位置。10 分（600 秒）刻み */
async function dropoff(id: string) {
  return db.all<Row>(sql`
    SELECT (last_position_seconds / 600) * 600 AS bucket_start, COUNT(*) AS viewers
      FROM webinar_viewers WHERE webinar_id = ${id}
     GROUP BY bucket_start ORDER BY bucket_start`);
}

/** 友だちごと。回数は全回、位置・CTA・フォームは最新の回だけ */
async function participants(id: string, limit: number) {
  return db.all<Row>(sql`
    WITH ranked AS (
      SELECT v.*,
             COUNT(*) OVER (PARTITION BY v.webinar_id, v.friend_id) AS sessions,
             MIN(v.joined_at) OVER (PARTITION BY v.webinar_id, v.friend_id) AS first_joined_at,
             ROW_NUMBER() OVER (PARTITION BY v.webinar_id, v.friend_id
                                ORDER BY datetime(v.joined_at) DESC, v.session_start_at DESC, v.id DESC) AS recency_rank
        FROM webinar_viewers v WHERE v.webinar_id = ${id}
    )
    SELECT v.friend_id, f.display_name AS friend_name, f.picture_url, v.sessions, v.first_joined_at,
           v.joined_at AS latest_joined_at, v.last_position_seconds AS latest_watched_seconds, v.cta_clicked_at,
           CASE WHEN EXISTS (SELECT 1 FROM webinar_registrations r WHERE r.webinar_id = v.webinar_id AND r.friend_id = v.friend_id)
                THEN 1 ELSE 0 END AS registered,
           (SELECT MAX(fs.created_at) FROM form_submissions fs
              JOIN webinar_ctas wc ON wc.form_id = fs.form_id
             WHERE wc.webinar_id = v.webinar_id AND fs.friend_id = v.friend_id
               AND datetime(fs.created_at) >= datetime(v.joined_at)) AS form_submitted_at
      FROM ranked v LEFT JOIN friends f ON f.id = v.friend_id
     WHERE v.recency_rank = 1
     ORDER BY datetime(v.joined_at) DESC
     LIMIT ${limit}`);
}

async function summary(id: string, completion: number) {
  return (
    (await db.get<Row>(sql`
      WITH viewer_rollup AS (
        SELECT friend_id, MAX(last_position_seconds) AS max_watched_seconds,
               MAX(CASE WHEN cta_clicked_at IS NOT NULL THEN 1 ELSE 0 END) AS clicked
          FROM webinar_viewers WHERE webinar_id = ${id} GROUP BY friend_id
      ), form_submitters AS (
        SELECT DISTINCT fs.friend_id FROM form_submissions fs
          JOIN webinar_ctas wc ON wc.form_id = fs.form_id
          JOIN webinars w ON w.id = wc.webinar_id
         WHERE wc.webinar_id = ${id} AND fs.created_at >= w.created_at
      )
      SELECT
        (SELECT COUNT(DISTINCT friend_id) FROM webinar_registrations WHERE webinar_id = ${id}) AS reservations,
        COUNT(*) AS viewers,
        COALESCE(SUM(CASE WHEN EXISTS (SELECT 1 FROM webinar_registrations r WHERE r.webinar_id = ${id} AND r.friend_id = vr.friend_id)
                     THEN 1 ELSE 0 END), 0) AS registered_and_joined,
        COALESCE(SUM(CASE WHEN vr.max_watched_seconds >= 300 THEN 1 ELSE 0 END), 0) AS watched_5m,
        COALESCE(SUM(CASE WHEN vr.max_watched_seconds >= 900 THEN 1 ELSE 0 END), 0) AS watched_15m,
        COALESCE(SUM(CASE WHEN vr.max_watched_seconds >= ${completion} THEN 1 ELSE 0 END), 0) AS completed,
        COALESCE(CAST(AVG(vr.max_watched_seconds) AS INTEGER), 0) AS avg_watched_seconds,
        COALESCE(SUM(vr.clicked), 0) AS cta_clicks,
        COALESCE(SUM(CASE WHEN fs.friend_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS form_submissions
      FROM viewer_rollup vr LEFT JOIN form_submitters fs ON fs.friend_id = vr.friend_id`)) ?? {}
  );
}

/** 日ごと。JST の保存文字列の先頭 10 字で日付を取る */
async function daily(id: string) {
  return db.all<Row>(sql`
    WITH regs AS (SELECT friend_id, created_at FROM webinar_registrations WHERE webinar_id = ${id}),
         views AS (SELECT friend_id, joined_at, cta_clicked_at FROM webinar_viewers WHERE webinar_id = ${id}),
         submissions AS (
           SELECT fs.friend_id, fs.created_at FROM form_submissions fs
             JOIN webinar_ctas wc ON wc.form_id = fs.form_id
             JOIN webinars w ON w.id = wc.webinar_id
            WHERE wc.webinar_id = ${id} AND fs.created_at >= w.created_at),
         dates AS (
           SELECT substr(created_at, 1, 10) AS stat_date FROM regs
           UNION SELECT substr(joined_at, 1, 10) FROM views
           UNION SELECT substr(cta_clicked_at, 1, 10) FROM views WHERE cta_clicked_at IS NOT NULL
           UNION SELECT substr(created_at, 1, 10) FROM submissions)
    SELECT d.stat_date,
           (SELECT COUNT(DISTINCT friend_id) FROM regs WHERE substr(created_at, 1, 10) = d.stat_date) AS reservations,
           (SELECT COUNT(DISTINCT friend_id) FROM views WHERE substr(joined_at, 1, 10) = d.stat_date) AS viewers,
           (SELECT COUNT(DISTINCT friend_id) FROM views WHERE substr(cta_clicked_at, 1, 10) = d.stat_date) AS cta_clicks,
           (SELECT COUNT(DISTINCT friend_id) FROM submissions WHERE substr(created_at, 1, 10) = d.stat_date) AS form_submissions
      FROM dates d
     WHERE d.stat_date IS NOT NULL AND d.stat_date <> ''
     ORDER BY d.stat_date ASC`);
}

/** CTA → フォームのファネル。追客の設定の enabled_at より後だけを数える（設定が無ければ 0 が多くなる） */
async function formFunnel(id: string) {
  const row =
    (await db.get<Row>(sql`
      WITH config AS (SELECT enabled_at FROM webinar_followup_configs WHERE webinar_id = ${id}),
           first_cta AS (SELECT MIN(at_seconds) AS at_seconds FROM webinar_ctas WHERE webinar_id = ${id}),
           tracked_forms AS (SELECT DISTINCT form_id FROM webinar_ctas WHERE webinar_id = ${id} AND form_id IS NOT NULL)
      SELECT
        (SELECT COUNT(DISTINCT v.friend_id) FROM webinar_viewers v, config, first_cta
          WHERE v.webinar_id = ${id} AND datetime(v.joined_at) >= datetime(config.enabled_at)
            AND v.last_position_seconds >= first_cta.at_seconds) AS cta_impressions,
        (SELECT COUNT(DISTINCT v.friend_id) FROM webinar_viewers v, config
          WHERE v.webinar_id = ${id} AND v.cta_clicked_at IS NOT NULL
            AND datetime(v.cta_clicked_at) >= datetime(config.enabled_at)) AS cta_clicks,
        (SELECT COUNT(DISTINCT fo.friend_id) FROM form_opens fo, config
          WHERE fo.form_id IN (SELECT form_id FROM tracked_forms) AND fo.friend_id IS NOT NULL
            AND datetime(fo.opened_at) >= datetime(config.enabled_at)) AS form_opens,
        (SELECT COUNT(DISTINCT e.friend_id) FROM webinar_funnel_events e WHERE e.webinar_id = ${id} AND e.event_type = 'form_start') AS form_starts,
        (SELECT COUNT(DISTINCT e.friend_id) FROM webinar_funnel_events e WHERE e.webinar_id = ${id} AND e.event_type = 'submit_attempt') AS submit_attempts,
        (SELECT COUNT(DISTINCT fs.friend_id) FROM form_submissions fs, config
          WHERE fs.form_id IN (SELECT form_id FROM tracked_forms)
            AND datetime(fs.created_at) >= datetime(config.enabled_at)) AS submit_successes,
        (SELECT COUNT(DISTINCT e.friend_id) FROM webinar_funnel_events e WHERE e.webinar_id = ${id} AND e.event_type = 'submit_error') AS submit_errors`)) ?? {};
  const fields = await db.all<Row>(sql`
    SELECT field_name, COUNT(DISTINCT friend_id) AS users FROM webinar_funnel_events
     WHERE webinar_id = ${id} AND event_type = 'field_complete' AND field_name <> ''
     GROUP BY field_name ORDER BY users DESC, field_name ASC`);
  return { row, fields };
}

export async function getWebinarAnalytics(webinar: { id: string; duration_seconds: number }) {
  const id = webinar.id;
  const completion = Math.max(1, Math.floor(webinar.duration_seconds * 0.9));
  const [sessions, drops, people, sum, days, funnel] = await Promise.all([
    sessionStats(id),
    dropoff(id),
    participants(id, 200),
    summary(id, completion),
    daily(id),
    formFunnel(id),
  ]);
  return {
    summary: {
      reservations: num(sum.reservations),
      viewers: num(sum.viewers),
      registeredAndJoined: num(sum.registered_and_joined),
      watched5m: num(sum.watched_5m),
      watched15m: num(sum.watched_15m),
      completed: num(sum.completed),
      avgWatchedSeconds: num(sum.avg_watched_seconds),
      ctaClicks: num(sum.cta_clicks),
      formSubmissions: num(sum.form_submissions),
    },
    daily: days.map((d) => ({
      date: d.stat_date,
      reservations: d.reservations,
      viewers: d.viewers,
      ctaClicks: d.cta_clicks,
      formSubmissions: d.form_submissions,
    })),
    participants: people.map((p) => ({
      friendId: p.friend_id,
      friendName: p.friend_name,
      pictureUrl: p.picture_url,
      sessions: p.sessions,
      firstJoinedAt: p.first_joined_at,
      latestJoinedAt: p.latest_joined_at,
      latestWatchedSeconds: p.latest_watched_seconds,
      // 古い管理画面のための互換の項目
      maxWatchedSeconds: p.latest_watched_seconds,
      ctaClickedAt: p.cta_clicked_at,
      registered: Boolean(p.registered),
      formSubmittedAt: p.form_submitted_at,
    })),
    sessions: sessions.map((s) => ({
      sessionStartAt: s.session_start_at,
      viewers: s.viewers,
      avgWatchedSeconds: s.avg_watched_seconds,
      ctaClicks: s.cta_clicks,
    })),
    dropoff: drops.map((d) => ({ bucketStart: d.bucket_start, viewers: d.viewers })),
    formFunnel: {
      ctaImpressions: num(funnel.row.cta_impressions),
      ctaClicks: num(funnel.row.cta_clicks),
      formOpens: num(funnel.row.form_opens),
      formStarts: num(funnel.row.form_starts),
      submitAttempts: num(funnel.row.submit_attempts),
      submitSuccesses: num(funnel.row.submit_successes),
      submitErrors: num(funnel.row.submit_errors),
      fieldCompletions: funnel.fields.map((f) => ({ fieldName: f.field_name, users: f.users })),
    },
  };
}
