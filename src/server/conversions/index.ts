// コンバージョン（CV ポイント、CV の記録、集計、アフィリエイトの承認とマイルの反映）。
import { conversionEvents, conversionPoints, friends } from '@schema';
import { and, db, desc, eq, gte, lte, sql, type SQL } from 'void/db';
import { resolveAffiliateAttribution, type ApprovalStatus } from '../affiliates/report';
import { notifyAffiliateApproval } from '../affiliates/notify';
import { ApiError } from '../http';
import { DEFAULT_MILEAGE_PROGRAM_ID, postMileageEntry, recordEngagementEvent, type MileageLedgerRow } from '../mileage';
import { jstNow } from '../time';

type PointRow = typeof conversionPoints.$inferSelect;
type EventRow = typeof conversionEvents.$inferSelect;

export function serializePoint(p: PointRow) {
  return { id: p.id, name: p.name, eventType: p.eventType, value: p.value, createdAt: p.createdAt };
}

export function serializeEvent(e: EventRow) {
  return {
    id: e.id,
    conversionPointId: e.conversionPointId,
    friendId: e.friendId,
    userId: e.userId,
    affiliateCode: e.affiliateCode,
    metadata: e.metadata,
    createdAt: e.createdAt,
  };
}

export async function listConversionPoints(): Promise<PointRow[]> {
  return db.select().from(conversionPoints).orderBy(desc(conversionPoints.createdAt));
}

export async function createConversionPoint(input: { name: string; eventType: string; value?: number | null }): Promise<PointRow> {
  const [row] = await db
    .insert(conversionPoints)
    .values({ id: crypto.randomUUID(), name: input.name, eventType: input.eventType, value: input.value ?? null, createdAt: jstNow() })
    .returning();
  return row!;
}

/** 無い id でも成功。CV は外部キーの CASCADE で一緒に消える */
export async function deleteConversionPoint(id: string): Promise<void> {
  await db.delete(conversionPoints).where(eq(conversionPoints.id, id));
}

export interface TrackInput {
  conversionPointId: string;
  friendId: string;
  userId?: string | null;
  affiliateCode?: string | null;
  metadata?: Record<string, unknown> | null;
}

/**
 * CV を記録する。帰属は友だちの ref_tracking から last-touch で決め、帰属したら approval_status を pending にする。
 * affiliateCode は保存するだけ（紐付けには使わない）。
 * 友だちか CV ポイントが無ければ 404。外部キーの違反を 500 にしない。
 */
export async function trackConversion(input: TrackInput): Promise<EventRow> {
  const [point] = await db.select({ id: conversionPoints.id }).from(conversionPoints).where(eq(conversionPoints.id, input.conversionPointId)).limit(1);
  if (!point) throw new ApiError(404, 'Conversion point not found');
  const [friend] = await db.select({ id: friends.id }).from(friends).where(eq(friends.id, input.friendId)).limit(1);
  if (!friend) throw new ApiError(404, 'Friend not found');
  const attribution = await resolveAffiliateAttribution(input.friendId);
  const [row] = await db
    .insert(conversionEvents)
    .values({
      id: crypto.randomUUID(),
      conversionPointId: input.conversionPointId,
      friendId: input.friendId,
      userId: input.userId ?? null,
      affiliateCode: input.affiliateCode ?? null,
      metadata: input.metadata ? JSON.stringify(input.metadata) : null,
      createdAt: jstNow(),
      affiliateId: attribution?.affiliateId ?? null,
      attributedRefCode: attribution?.refCode ?? null,
      approvalStatus: attribution ? 'pending' : null,
    })
    .returning();
  return row!;
}

export interface EventFilters {
  conversionPointId?: string;
  friendId?: string;
  affiliateCode?: string;
  startDate?: string;
  endDate?: string;
  limit: number;
  offset: number;
}

export async function listConversionEvents(filters: EventFilters): Promise<EventRow[]> {
  const conds: SQL[] = [];
  if (filters.conversionPointId) conds.push(eq(conversionEvents.conversionPointId, filters.conversionPointId));
  if (filters.friendId) conds.push(eq(conversionEvents.friendId, filters.friendId));
  if (filters.affiliateCode) conds.push(eq(conversionEvents.affiliateCode, filters.affiliateCode));
  if (filters.startDate) conds.push(gte(conversionEvents.createdAt, filters.startDate));
  if (filters.endDate) conds.push(lte(conversionEvents.createdAt, filters.endDate));
  return db
    .select()
    .from(conversionEvents)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(conversionEvents.createdAt))
    .limit(filters.limit)
    .offset(filters.offset);
}

/**
 * CV ポイントごとの集計。
 * CV の行だけを足す（LEFT JOIN の SUM(cp.value) だと、CV が 0 件のポイントにも value が1回入る）。
 */
export async function getConversionReport(range: { startDate?: string; endDate?: string }) {
  const on: SQL[] = [];
  if (range.startDate) on.push(sql` AND ce.created_at >= ${range.startDate}`);
  if (range.endDate) on.push(sql` AND ce.created_at <= ${range.endDate}`);
  const rows = await db.all<{
    conversion_point_id: string;
    conversion_point_name: string;
    event_type: string;
    total_count: number;
    total_value: number;
  }>(sql`
    SELECT cp.id AS conversion_point_id, cp.name AS conversion_point_name, cp.event_type,
           COUNT(ce.id) AS total_count,
           COALESCE(SUM(CASE WHEN ce.id IS NOT NULL THEN cp.value END), 0) AS total_value
      FROM conversion_points cp
      LEFT JOIN conversion_events ce ON ce.conversion_point_id = cp.id${on.length ? sql.join(on) : sql``}
     GROUP BY cp.id
     ORDER BY total_count DESC`);
  return rows.map((r) => ({
    conversionPointId: r.conversion_point_id,
    conversionPointName: r.conversion_point_name,
    eventType: r.event_type,
    totalCount: r.total_count,
    totalValue: r.total_value,
  }));
}

/**
 * 承認・却下。帰属していない CV と無い CV は false。同じ状態なら 'already_set'。
 * 同じ状態への書き込みはしない（二度押しで承認通知を2回出さない）。
 */
export async function setConversionApproval(eventId: string, status: 'approved' | 'rejected'): Promise<boolean | 'already_set'> {
  const res = await db.run(sql`
    UPDATE conversion_events SET approval_status = ${status}, approved_at = ${jstNow()}
     WHERE id = ${eventId} AND affiliate_id IS NOT NULL AND (approval_status IS NULL OR approval_status != ${status})`);
  if ((res.meta?.changes ?? 0) > 0) return true;
  const existing = await db.get<{ id: string }>(sql`
    SELECT id FROM conversion_events WHERE id = ${eventId} AND affiliate_id IS NOT NULL AND approval_status = ${status}`);
  return existing ? 'already_set' : false;
}

interface MileageContext {
  approval_status: ApprovalStatus | null;
  approved_at: string | null;
  created_at: string;
  subject_friend_id: string | null;
  subject_user_id: string | null;
  beneficiary_friend_id: string | null;
  beneficiary_user_id: string | null;
  offer_id: string | null;
  offer_name: string | null;
  reward_amount: number | null;
  reward_miles: number | null;
  mileage_program_id: string | null;
  affiliate_id: string;
}

async function loadApprovalContext(eventId: string): Promise<MileageContext | null> {
  return db.get<MileageContext>(sql`
    SELECT ce.approval_status, ce.approved_at, ce.created_at, ce.affiliate_id,
           ce.friend_id AS subject_friend_id, subject.user_id AS subject_user_id,
           a.friend_id AS beneficiary_friend_id, beneficiary.user_id AS beneficiary_user_id,
           off.id AS offer_id, off.name AS offer_name, off.reward_amount, off.reward_miles, off.mileage_program_id
      FROM conversion_events ce
      JOIN affiliates a ON a.id = ce.affiliate_id
      LEFT JOIN friends subject ON subject.id = ce.friend_id
      LEFT JOIN friends beneficiary ON beneficiary.id = a.friend_id
      LEFT JOIN affiliate_links al ON al.ref_code = ce.attributed_ref_code AND al.affiliate_id = ce.affiliate_id
      LEFT JOIN affiliate_offers off ON off.id = al.offer_id
     WHERE ce.id = ${eventId} AND ce.affiliate_id IS NOT NULL`);
}

/**
 * 承認の結果をマイルに反映する。何度呼んでも同じ結果（冪等キー）。
 * 承認は案件の reward_miles を付与し、却下は付与済みの行を打ち消す行を足す（元の行は消さない）。
 */
export async function syncAffiliateConversionMileage(eventId: string, status: 'approved' | 'rejected'): Promise<void> {
  const ctx = await loadApprovalContext(eventId);
  if (!ctx) throw new Error(`Attributed conversion event not found: ${eventId}`);
  if (ctx.approval_status !== status) throw new Error(`Conversion approval status changed while syncing mileage: ${eventId}`);

  const programId = ctx.mileage_program_id ?? DEFAULT_MILEAGE_PROGRAM_ID;
  const version = ctx.approved_at ?? `legacy-${status}`;
  const occurredAt = ctx.approved_at ?? ctx.created_at;
  const metadata = { offerId: ctx.offer_id, offerName: ctx.offer_name };
  const event = await recordEngagementEvent({
    programId,
    idempotencyKey: `affiliate-conversion:${eventId}:${status}:${version}`,
    eventType: status === 'approved' ? 'affiliate_conversion_approved' : 'affiliate_conversion_rejected',
    source: 'affiliate_conversion',
    sourceEventId: eventId,
    actorUserId: ctx.beneficiary_user_id,
    actorFriendId: ctx.beneficiary_friend_id,
    subjectUserId: ctx.subject_user_id,
    subjectFriendId: ctx.subject_friend_id,
    metadata,
    occurredAt,
  });

  if (status === 'approved') {
    const miles = ctx.reward_miles ?? 0;
    if (miles <= 0) return;
    await postMileageEntry({
      programId,
      beneficiaryUserId: ctx.beneficiary_user_id,
      beneficiaryFriendId: ctx.beneficiary_friend_id,
      engagementEventId: event.id,
      entryType: 'grant',
      status: 'available',
      amount: miles,
      reason: ctx.offer_name ? `${ctx.offer_name}の紹介成果承認` : '紹介成果承認',
      source: 'affiliate_conversion',
      sourceEventId: eventId,
      idempotencyKey: `affiliate-conversion-grant:${eventId}:${version}`,
      metadata,
      occurredAt,
    });
    return;
  }

  const grants = await db.all<MileageLedgerRow>(sql`
    SELECT original.* FROM mileage_ledger original
      LEFT JOIN mileage_ledger reversal ON reversal.reverses_entry_id = original.id
     WHERE original.program_id = ${programId} AND original.source = 'affiliate_conversion'
       AND original.source_event_id = ${eventId} AND original.entry_type = 'grant'
       AND original.status = 'available' AND reversal.id IS NULL`);
  for (const grant of grants) {
    await postMileageEntry({
      programId,
      beneficiaryUserId: grant.beneficiary_user_id,
      beneficiaryFriendId: grant.beneficiary_friend_id,
      engagementEventId: event.id,
      entryType: 'reversal',
      status: 'available',
      amount: -grant.amount,
      reason: '紹介成果の却下による取消',
      source: 'affiliate_conversion',
      sourceEventId: eventId,
      idempotencyKey: `affiliate-conversion-reversal:${grant.id}`,
      reversesEntryId: grant.id,
      metadata: { originalEntryId: grant.id },
      occurredAt,
    });
  }
}

/**
 * `PATCH /api/conversions/events/:id/approval` の本体。マイルの反映は同じ状態でも毎回走らせる
 * （前の要求が途中で落ちたときの再実行で直すため）。承認に変わったときだけ本人へ通知する。
 */
export async function decideConversionApproval(eventId: string, status: 'approved' | 'rejected'): Promise<{ id: string; approvalStatus: string }> {
  const updated = await setConversionApproval(eventId, status);
  if (updated === false) throw new ApiError(404, 'Attributed conversion event not found');
  await syncAffiliateConversionMileage(eventId, status);
  if (updated === true && status === 'approved') {
    try {
      const ctx = await loadApprovalContext(eventId);
      if (ctx) await notifyAffiliateApproval(ctx.affiliate_id, ctx.offer_name, ctx.reward_amount ?? 0);
    } catch (error) {
      console.error('Affiliate approval notify failed (non-blocking):', error);
    }
  }
  return { id: eventId, approvalStatus: status };
}
