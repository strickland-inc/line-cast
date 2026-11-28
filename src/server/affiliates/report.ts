// アフィリエイトの帰属と集計。
// 帰属は last-touch。90 日以内、affiliate_links に当たる ref、自己クリックを除く。
// 時刻は JST の ISO と SQLite の datetime('now')（UTC）が混ざるので、比べるときは julianday() を通す。
import { affiliates } from '@schema';
import { db, eq, sql, type SQL } from 'void/db';
import { jstNow } from '../time';

export const ATTRIBUTION_WINDOW_DAYS = 90;

/**
 * 同じ人の目印。LINE のプロフィール画像の URL の中ほど → users.id → friends.id の順。
 * friends を `friends` の名前で JOIN したクエリの中で使う。
 */
const IDENTITY_KEY_SQL = sql.raw(`COALESCE(
  CASE
    WHEN friends.picture_url LIKE 'https://sprofile.line-scdn.net/%' THEN SUBSTR(friends.picture_url, 42, 80)
    WHEN friends.picture_url LIKE 'https://profile.line-scdn.net/%' THEN SUBSTR(friends.picture_url, 41, 80)
    ELSE NULL
  END,
  'uid:' || friends.user_id,
  'solo:' || friends.id
)`);

/** 友だち `f`（外側のクエリ）の、追加の時点で勝ったアフィリエイトの ref の行。column に返す列を指定する */
function winnerSubquery(column: 'affiliate_id' | 'ref_code', alias = 'f'): SQL {
  const col = column === 'affiliate_id' ? 'al_w.affiliate_id' : 'rt_w.ref_code';
  return sql.raw(`(
    SELECT ${col}
      FROM ref_tracking rt_w
      JOIN affiliate_links al_w ON al_w.ref_code = rt_w.ref_code
      JOIN affiliates a_w ON a_w.id = al_w.affiliate_id
     WHERE rt_w.friend_id = ${alias}.id
       AND julianday(rt_w.created_at) >= julianday(${alias}.created_at) - ${ATTRIBUTION_WINDOW_DAYS}
       AND julianday(rt_w.created_at) <= julianday(${alias}.created_at)
       AND (a_w.friend_id IS NULL OR a_w.friend_id != rt_w.friend_id)
     ORDER BY julianday(rt_w.created_at) DESC
     LIMIT 1
  )`);
}

const empty = sql``;

function dateRange(column: string, range: { startDate?: string; endDate?: string }): SQL {
  const parts: SQL[] = [];
  if (range.startDate) parts.push(sql` AND julianday(${sql.raw(column)}) >= julianday(${range.startDate})`);
  if (range.endDate) parts.push(sql` AND julianday(${sql.raw(column)}) <= julianday(${range.endDate})`);
  return parts.length ? sql.join(parts) : empty;
}

/** CV をどのアフィリエイトに帰属させるか。無ければ null */
export async function resolveAffiliateAttribution(friendId: string, at: string = jstNow()): Promise<{ affiliateId: string; refCode: string } | null> {
  const row = await db.get<{ affiliate_id: string; ref_code: string }>(sql`
    SELECT al.affiliate_id AS affiliate_id, rt.ref_code AS ref_code
      FROM ref_tracking rt
      JOIN affiliate_links al ON al.ref_code = rt.ref_code
      JOIN affiliates a ON a.id = al.affiliate_id
     WHERE rt.friend_id = ${friendId}
       AND julianday(rt.created_at) >= julianday(${at}) - ${ATTRIBUTION_WINDOW_DAYS}
       AND julianday(rt.created_at) <= julianday(${at})
       AND (a.friend_id IS NULL OR a.friend_id != rt.friend_id)
     ORDER BY julianday(rt.created_at) DESC
     LIMIT 1`);
  return row ? { affiliateId: row.affiliate_id, refCode: row.ref_code } : null;
}

export interface ReportRange {
  startDate?: string;
  endDate?: string;
}

const STATUS = sql.raw(`COALESCE(ce.approval_status, 'pending')`);

/** `GET /api/affiliates/:id/report`。アフィリエイターが居なければ null */
export async function getAffiliateReportV2(affiliateId: string, range: ReportRange) {
  const [affiliate] = await db.select().from(affiliates).where(eq(affiliates.id, affiliateId)).limit(1);
  if (!affiliate) return null;

  const clicks = await db.get<{ n: number }>(sql`
    SELECT COUNT(*) AS n FROM ref_tracking rt JOIN affiliate_links al ON al.ref_code = rt.ref_code
     WHERE al.affiliate_id = ${affiliateId}${dateRange('rt.created_at', range)}`);
  const linkClicks = await db.get<{ n: number }>(sql`
    SELECT COALESCE(SUM(click_count), 0) AS n FROM affiliate_links WHERE affiliate_id = ${affiliateId}`);
  const friendAdds = await db.get<{ n: number }>(sql`
    SELECT COUNT(*) AS n FROM friends f
     WHERE ${winnerSubquery('affiliate_id')} = ${affiliateId}${dateRange('f.created_at', range)}`);

  const cvWhere = sql`ce.affiliate_id = ${affiliateId}${dateRange('ce.created_at', range)}`;
  const byPoint = await db.all<{ conversion_point_id: string; name: string; count: number; value: number }>(sql`
    SELECT cp.id AS conversion_point_id, cp.name AS name, COUNT(*) AS count, COALESCE(SUM(cp.value), 0) AS value
      FROM conversion_events ce JOIN conversion_points cp ON cp.id = ce.conversion_point_id
     WHERE ${cvWhere} AND ${STATUS} != 'rejected'
     GROUP BY cp.id, cp.name ORDER BY count DESC`);
  const conversionsByPoint = byPoint.map((r) => ({ conversionPointId: r.conversion_point_id, name: r.name, count: r.count, value: r.value }));
  const revenue = conversionsByPoint.reduce((s, p) => s + p.value, 0);

  const statusRows = await db.all<{ status: string; count: number }>(sql`
    SELECT ${STATUS} AS status, COUNT(*) AS count FROM conversion_events ce WHERE ${cvWhere} GROUP BY ${STATUS}`);
  let conversionsPending = 0;
  let conversionsApproved = 0;
  let conversionsRejected = 0;
  for (const r of statusRows) {
    if (r.status === 'approved') conversionsApproved = r.count;
    else if (r.status === 'rejected') conversionsRejected = r.count;
    else conversionsPending += r.count;
  }

  const offerRows = await db.all<{ offer_id: string; offer_name: string; reward_amount: number; approved: number; pending: number }>(sql`
    SELECT off.id AS offer_id, off.name AS offer_name, off.reward_amount AS reward_amount,
           SUM(CASE WHEN ${STATUS} = 'approved' THEN 1 ELSE 0 END) AS approved,
           SUM(CASE WHEN ${STATUS} = 'pending' THEN 1 ELSE 0 END) AS pending
      FROM conversion_events ce
      JOIN affiliate_links al ON al.ref_code = ce.attributed_ref_code
      JOIN affiliate_offers off ON off.id = al.offer_id
     WHERE ${cvWhere} AND ${STATUS} != 'rejected'
     GROUP BY off.id, off.name, off.reward_amount
     ORDER BY approved DESC, off.name ASC`);
  const byOffer = offerRows.map((r) => ({
    offerId: r.offer_id,
    offerName: r.offer_name,
    rewardAmount: r.reward_amount,
    conversionsApproved: r.approved,
    conversionsPending: r.pending,
    confirmedReward: r.approved * r.reward_amount,
  }));

  const dupRows = await db.all<{ friend_id: string; identity_key: string }>(sql`
    WITH attributed AS (
      SELECT friends.id AS friend_id, ${IDENTITY_KEY_SQL} AS identity_key
        FROM friends
       WHERE ${winnerSubquery('affiliate_id', 'friends')} = ${affiliateId}
    ), dup_keys AS (
      SELECT identity_key FROM attributed GROUP BY identity_key HAVING COUNT(*) >= 2
    )
    SELECT a.friend_id, a.identity_key FROM attributed a JOIN dup_keys d ON d.identity_key = a.identity_key
     ORDER BY a.identity_key, a.friend_id`);

  return {
    affiliateId: affiliate.id,
    affiliateName: affiliate.name,
    code: affiliate.code,
    commissionRate: affiliate.commissionRate,
    clicks: clicks?.n ?? 0,
    linkClicks: linkClicks?.n ?? 0,
    friendAdds: friendAdds?.n ?? 0,
    conversions: conversionsPending + conversionsApproved,
    conversionsPending,
    conversionsApproved,
    conversionsRejected,
    conversionsByPoint,
    revenue,
    estimatedCommission: revenue * affiliate.commissionRate,
    confirmedReward: byOffer.reduce((s, o) => s + o.confirmedReward, 0),
    byOffer,
    duplicateFlags: dupRows.map((r) => ({ friendId: r.friend_id, identityKey: r.identity_key })),
  };
}

/** `GET /api/affiliates-report`（旧版）。全アフィリエイター */
export async function getAllAffiliatesReport(range: ReportRange) {
  const cvRange = sql`${range.startDate ? sql` AND ce.created_at >= ${range.startDate}` : empty}${range.endDate ? sql` AND ce.created_at <= ${range.endDate}` : empty}`;
  const rows = await db.all<{
    affiliate_id: string;
    affiliate_name: string;
    code: string;
    commission_rate: number;
    total_clicks: number;
    total_conversions: number;
    total_revenue: number;
    link_count: number;
    friend_adds: number;
  }>(sql`
    WITH friend_adds AS (
      SELECT winner AS affiliate_id, COUNT(*) AS friend_adds
        FROM (SELECT ${winnerSubquery('affiliate_id')} AS winner FROM friends f WHERE 1 = 1${dateRange('f.created_at', range)})
       WHERE winner IS NOT NULL
       GROUP BY winner
    )
    SELECT a.id AS affiliate_id, a.name AS affiliate_name, a.code, a.commission_rate,
           (SELECT COUNT(*) FROM ref_tracking rt JOIN affiliate_links al ON al.ref_code = rt.ref_code
             WHERE al.affiliate_id = a.id${dateRange('rt.created_at', range)}) AS total_clicks,
           (SELECT COUNT(*) FROM conversion_events ce
             WHERE (ce.affiliate_id = a.id OR ce.affiliate_code = a.code)${cvRange}) AS total_conversions,
           (SELECT COALESCE(SUM(cp.value), 0) FROM conversion_events ce JOIN conversion_points cp ON cp.id = ce.conversion_point_id
             WHERE (ce.affiliate_id = a.id OR ce.affiliate_code = a.code)${cvRange}) AS total_revenue,
           (SELECT COUNT(*) FROM affiliate_links al WHERE al.affiliate_id = a.id) AS link_count,
           COALESCE(fa.friend_adds, 0) AS friend_adds
      FROM affiliates a
      LEFT JOIN friend_adds fa ON fa.affiliate_id = a.id
     ORDER BY total_conversions DESC`);
  return rows.map((r) => ({
    affiliateId: r.affiliate_id,
    affiliateName: r.affiliate_name,
    code: r.code,
    commissionRate: r.commission_rate,
    totalClicks: r.total_clicks,
    totalConversions: r.total_conversions,
    totalRevenue: r.total_revenue,
    linkCount: r.link_count,
    friendAdds: r.friend_adds,
  }));
}

export interface AffiliateLinkStat {
  friendAdds: number;
  /** 却下を除いた CV（承認 + 保留） */
  conversions: number;
  conversionsPending: number;
  conversionsApproved: number;
}

/** リンク（ref コード）ごとの友だち追加と CV。動きの無いリンクは入らない */
export async function getAffiliateLinkStats(affiliateId: string): Promise<Map<string, AffiliateLinkStat>> {
  const stats = new Map<string, AffiliateLinkStat>();
  const ensure = (refCode: string): AffiliateLinkStat => {
    let s = stats.get(refCode);
    if (!s) stats.set(refCode, (s = { friendAdds: 0, conversions: 0, conversionsPending: 0, conversionsApproved: 0 }));
    return s;
  };
  const cvRows = await db.all<{ ref_code: string; approved: number; pending: number }>(sql`
    SELECT attributed_ref_code AS ref_code,
           SUM(CASE WHEN COALESCE(approval_status, 'pending') = 'approved' THEN 1 ELSE 0 END) AS approved,
           SUM(CASE WHEN COALESCE(approval_status, 'pending') = 'pending' THEN 1 ELSE 0 END) AS pending
      FROM conversion_events
     WHERE affiliate_id = ${affiliateId} AND attributed_ref_code IS NOT NULL
     GROUP BY attributed_ref_code`);
  for (const r of cvRows) {
    const s = ensure(r.ref_code);
    s.conversionsApproved = r.approved;
    s.conversionsPending = r.pending;
    s.conversions = r.approved + r.pending;
  }
  const faRows = await db.all<{ ref_code: string; friend_adds: number }>(sql`
    SELECT winner_ref AS ref_code, COUNT(*) AS friend_adds
      FROM (SELECT ${winnerSubquery('ref_code')} AS winner_ref FROM friends f WHERE ${winnerSubquery('affiliate_id')} = ${affiliateId})
     WHERE winner_ref IS NOT NULL
     GROUP BY winner_ref`);
  for (const r of faRows) ensure(r.ref_code).friendAdds = r.friend_adds;
  return stats;
}

export type JourneyEventType = 'touch' | 'friend_add' | 'form' | 'conversion';

export interface JourneyEvent {
  at: string;
  type: JourneyEventType;
  refCode?: string;
  affiliateId?: string;
  label?: string;
  detail?: string;
}

/** `GET /api/friends/:id/journey`。1人の行動を古い順に並べる。友だちが居なければ空 */
export async function getFriendJourney(friendId: string): Promise<JourneyEvent[]> {
  const rows = await db.all<{
    at: string;
    type: JourneyEventType;
    ref_code: string | null;
    affiliate_id: string | null;
    label: string | null;
    detail: string | null;
  }>(sql`
    SELECT at, type, ref_code, affiliate_id, label, detail FROM (
      SELECT rt.created_at AS at, 'touch' AS type, rt.ref_code AS ref_code, al.affiliate_id AS affiliate_id,
             NULL AS label, rt.source_url AS detail
        FROM ref_tracking rt LEFT JOIN affiliate_links al ON al.ref_code = rt.ref_code
       WHERE rt.friend_id = ${friendId}
      UNION ALL
      SELECT f.created_at, 'friend_add', NULL, NULL, NULL, NULL FROM friends f WHERE f.id = ${friendId}
      UNION ALL
      SELECT fs.created_at, 'form', NULL, NULL, fo.name, NULL
        FROM form_submissions fs LEFT JOIN forms fo ON fo.id = fs.form_id
       WHERE fs.friend_id = ${friendId}
      UNION ALL
      SELECT ce.created_at, 'conversion', ce.attributed_ref_code, ce.affiliate_id, cp.name, NULL
        FROM conversion_events ce LEFT JOIN conversion_points cp ON cp.id = ce.conversion_point_id
       WHERE ce.friend_id = ${friendId}
    )
    ORDER BY julianday(at) ASC, type ASC`);
  return rows.map((r) => {
    const event: JourneyEvent = { at: r.at, type: r.type };
    if (r.ref_code != null) event.refCode = r.ref_code;
    if (r.affiliate_id != null) event.affiliateId = r.affiliate_id;
    if (r.label != null) event.label = r.label;
    if (r.detail != null) event.detail = r.detail;
    return event;
  });
}

export interface JourneysOptions {
  limit?: number;
  beforeAt?: string;
  beforeId?: string;
}

/** `GET /api/affiliates/:id/journeys`。追加の新しい順、カーソルは (addedAt, friendId) */
export async function getAffiliateJourneys(affiliateId: string, options: JourneysOptions = {}) {
  const limit = Math.min(200, Math.max(1, options.limit ?? 50));
  const cursor =
    options.beforeAt && options.beforeId
      ? sql` AND (julianday(f.created_at) < julianday(${options.beforeAt})
               OR (julianday(f.created_at) = julianday(${options.beforeAt}) AND f.id < ${options.beforeId}))`
      : empty;
  const rows = await db.all<{
    friend_id: string;
    display_name: string | null;
    added_at: string;
    ref_code: string | null;
    touch_count: number;
    form_count: number;
    conversion_count: number;
    last_event_at: string;
  }>(sql`
    WITH attributed AS (
      SELECT f.id AS friend_id, f.display_name AS display_name, f.created_at AS added_at,
             ${winnerSubquery('ref_code')} AS ref_code
        FROM friends f
       WHERE ${winnerSubquery('affiliate_id')} = ${affiliateId}${cursor}
    )
    SELECT x.friend_id, x.display_name, x.added_at, x.ref_code,
           (SELECT COUNT(*) FROM ref_tracking rt WHERE rt.friend_id = x.friend_id) AS touch_count,
           (SELECT COUNT(*) FROM form_submissions fs WHERE fs.friend_id = x.friend_id) AS form_count,
           (SELECT COUNT(*) FROM conversion_events ce WHERE ce.friend_id = x.friend_id) AS conversion_count,
           (SELECT ev_at FROM (
              SELECT x.added_at AS ev_at
              UNION ALL SELECT rt.created_at FROM ref_tracking rt WHERE rt.friend_id = x.friend_id
              UNION ALL SELECT fs.created_at FROM form_submissions fs WHERE fs.friend_id = x.friend_id
              UNION ALL SELECT ce.created_at FROM conversion_events ce WHERE ce.friend_id = x.friend_id
            ) ORDER BY julianday(ev_at) DESC LIMIT 1) AS last_event_at
      FROM attributed x
     ORDER BY julianday(x.added_at) DESC, x.friend_id DESC
     LIMIT ${limit + 1}`);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map((r) => ({
      friendId: r.friend_id,
      displayName: r.display_name,
      addedAt: r.added_at,
      refCode: r.ref_code,
      touchCount: r.touch_count,
      formCount: r.form_count,
      conversionCount: r.conversion_count,
      lastEventAt: r.last_event_at,
    })),
    nextCursor: rows.length > limit && last ? { beforeAt: last.added_at, beforeId: last.friend_id } : null,
  };
}

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

/** `GET /api/conversions/approvals`。アフィリエイトに帰属した CV。duplicateFlag は同じアフィリエイターの中での同一人物の疑い */
export async function getConversionApprovalQueue(options: { status: ApprovalStatus; limit: number; offset: number }) {
  const rows = await db.all<{
    event_id: string;
    created_at: string;
    friend_id: string;
    friend_name: string | null;
    affiliate_id: string;
    affiliate_name: string | null;
    offer_name: string | null;
    conversion_point_name: string | null;
    value: number | null;
    approval_status: ApprovalStatus;
    duplicate_flag: number;
  }>(sql`
    WITH attributed_cv AS (
      SELECT DISTINCT ce.affiliate_id AS affiliate_id, friends.id AS friend_id, ${IDENTITY_KEY_SQL} AS identity_key
        FROM conversion_events ce JOIN friends ON friends.id = ce.friend_id
       WHERE ce.affiliate_id IS NOT NULL
    ), dup_keys AS (
      SELECT affiliate_id, identity_key FROM attributed_cv GROUP BY affiliate_id, identity_key HAVING COUNT(*) >= 2
    )
    SELECT ce.id AS event_id, ce.created_at AS created_at, ce.friend_id AS friend_id, friends.display_name AS friend_name,
           ce.affiliate_id AS affiliate_id, a.name AS affiliate_name, off.name AS offer_name,
           cp.name AS conversion_point_name, cp.value AS value, ce.approval_status AS approval_status,
           CASE WHEN dk.identity_key IS NOT NULL THEN 1 ELSE 0 END AS duplicate_flag
      FROM conversion_events ce
      JOIN friends ON friends.id = ce.friend_id
      LEFT JOIN affiliates a ON a.id = ce.affiliate_id
      LEFT JOIN conversion_points cp ON cp.id = ce.conversion_point_id
      LEFT JOIN affiliate_links al ON al.ref_code = ce.attributed_ref_code
      LEFT JOIN affiliate_offers off ON off.id = al.offer_id
      LEFT JOIN dup_keys dk ON dk.affiliate_id = ce.affiliate_id AND dk.identity_key = ${IDENTITY_KEY_SQL}
     WHERE ce.affiliate_id IS NOT NULL AND ce.approval_status = ${options.status}
     ORDER BY julianday(ce.created_at) DESC, ce.id DESC
     LIMIT ${options.limit} OFFSET ${options.offset}`);
  return rows.map((r) => ({
    eventId: r.event_id,
    createdAt: r.created_at,
    friendId: r.friend_id,
    friendName: r.friend_name,
    affiliateId: r.affiliate_id,
    affiliateName: r.affiliate_name,
    offerName: r.offer_name,
    conversionPointName: r.conversion_point_name,
    value: r.value,
    approvalStatus: r.approval_status,
    duplicateFlag: r.duplicate_flag === 1,
  }));
}
