// マイルの管理（会員一覧、集計、ルール）。
// 行動の記録とキュー（enqueueEngagementEvent）と台帳への反映は mileage の領域にある。
import { mileageRules } from '@schema';
import { asc, db, eq, sql } from 'void/db';
import { z } from 'zod';
import { DEFAULT_MILEAGE_PROGRAM_ID, ensureDefaultMileageProgram } from '../mileage/events';
import { rawSql } from '../mileage/raw';
import { jstNow } from '../time';

export type MileageRuleDbRow = typeof mileageRules.$inferSelect;

const conditionsSchema = z
  .object({
    dailyCapActions: z.number().optional(),
    uniquePerSubject: z.boolean().optional(),
    uniquePerSubjectPerDay: z.boolean().optional(),
    ignoreMultiplier: z.boolean().optional(),
    beneficiary: z.enum(['actor', 'referrer']).optional(),
    uniquePerReferredFriend: z.boolean().optional(),
    uniquePerReferredFriendPerSubject: z.boolean().optional(),
  })
  .nullish();

const REQUIRED = 'name, eventType and a positive integer amount are required';
const initialStatus = z.enum(['pending', 'available'], { error: 'initialStatus must be pending or available' });

export const createMileageRuleBody = z.object({
  name: z.string({ error: REQUIRED }).trim().min(1, { error: REQUIRED }),
  eventType: z.string({ error: REQUIRED }).trim().min(1, { error: REQUIRED }),
  amount: z.number({ error: REQUIRED }).int({ error: REQUIRED }).positive({ error: REQUIRED }),
  source: z.string().nullish(),
  initialStatus: initialStatus.optional(),
  conditions: conditionsSchema,
});

const AMOUNT = 'amount must be a positive integer';

export const updateMileageRuleBody = z.object({
  name: z.string().optional(),
  eventType: z.string().optional(),
  source: z.string().nullable().optional(),
  amount: z.number({ error: AMOUNT }).int({ error: AMOUNT }).positive({ error: AMOUNT }).optional(),
  initialStatus: initialStatus.optional(),
  conditions: conditionsSchema,
  isActive: z.boolean().optional(),
});

export function serializeMileageRule(rule: MileageRuleDbRow) {
  let conditions: Record<string, unknown> = {};
  if (rule.conditions) {
    try {
      conditions = JSON.parse(rule.conditions) as Record<string, unknown>;
    } catch {
      conditions = {};
    }
  }
  return {
    id: rule.id,
    name: rule.name,
    eventType: rule.eventType,
    source: rule.source,
    amount: rule.amount,
    initialStatus: rule.initialStatus,
    conditions,
    isActive: Boolean(rule.isActive),
    createdAt: rule.createdAt,
    updatedAt: rule.updatedAt,
  };
}

/** 既定のプログラムのルール（作成の順）。GET でも既定のプログラムを用意する */
export async function listMileageRules(): Promise<MileageRuleDbRow[]> {
  await ensureDefaultMileageProgram();
  return db
    .select()
    .from(mileageRules)
    .where(eq(mileageRules.programId, DEFAULT_MILEAGE_PROGRAM_ID))
    .orderBy(asc(mileageRules.createdAt), asc(mileageRules.id));
}

export async function getMileageRuleById(id: string): Promise<MileageRuleDbRow | null> {
  const [row] = await db.select().from(mileageRules).where(eq(mileageRules.id, id)).limit(1);
  return row ?? null;
}

export async function createMileageRule(input: z.infer<typeof createMileageRuleBody>): Promise<MileageRuleDbRow> {
  await ensureDefaultMileageProgram();
  const now = jstNow();
  const [row] = await db
    .insert(mileageRules)
    .values({
      id: crypto.randomUUID(),
      programId: DEFAULT_MILEAGE_PROGRAM_ID,
      name: input.name,
      eventType: input.eventType,
      source: input.source ?? null,
      amount: input.amount,
      initialStatus: input.initialStatus ?? 'available',
      conditions: input.conditions ? JSON.stringify(input.conditions) : null,
      isActive: 1,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return row!;
}

/** 渡した項目だけを変える。行が無ければ null */
export async function updateMileageRule(id: string, input: z.infer<typeof updateMileageRuleBody>): Promise<MileageRuleDbRow | null> {
  const set: Partial<typeof mileageRules.$inferInsert> = {};
  if (input.name !== undefined) set.name = input.name;
  if (input.eventType !== undefined) set.eventType = input.eventType;
  if (input.source !== undefined) set.source = input.source;
  if (input.amount !== undefined) set.amount = input.amount;
  if (input.initialStatus !== undefined) set.initialStatus = input.initialStatus;
  if (input.conditions !== undefined) set.conditions = input.conditions ? JSON.stringify(input.conditions) : null;
  if (input.isActive !== undefined) set.isActive = input.isActive ? 1 : 0;
  if (Object.keys(set).length > 0) {
    set.updatedAt = jstNow();
    await db.update(mileageRules).set(set).where(eq(mileageRules.id, id));
  }
  return getMileageRuleById(id);
}

export async function deleteMileageRule(id: string): Promise<void> {
  await db.delete(mileageRules).where(eq(mileageRules.id, id));
}

// ─── 会員の一覧と集計 ─────────────────────────────────────────────────────────

export interface MileageOverviewOptions {
  accountId: string | null;
  search: string;
  limit: number;
  offset: number;
}

// 同じ users.id に結ばれた全アカウントの行を1人の財布として束ねる（user:<id>、無ければ friend:<id>）
const OVERVIEW_CTES = `WITH profiles AS (
    SELECT CASE WHEN f.user_id IS NOT NULL THEN 'user:' || f.user_id ELSE 'friend:' || f.id END AS identity_key,
           MIN(f.id) AS primary_friend_id,
           COALESCE(MAX(u.display_name), MAX(f.display_name), '名前未設定') AS display_name,
           MAX(f.picture_url) AS picture_url,
           COUNT(DISTINCT f.line_account_id) AS account_count,
           GROUP_CONCAT(DISTINCT COALESCE(la.name, '未設定')) AS account_names,
           MAX(CASE
                 WHEN f.is_following = 1
                  AND f.current_follow_started_at IS NOT NULL
                  AND julianday('now', '+9 hours') > julianday(f.current_follow_started_at)
                 THEN CAST(julianday('now', '+9 hours') - julianday(f.current_follow_started_at) AS INTEGER)
                 ELSE 0
               END) AS following_days,
           SUM(COALESCE(f.unfollow_count, 0)) AS unfollow_count
      FROM friends f
      LEFT JOIN users u ON u.id = f.user_id
      LEFT JOIN line_accounts la ON la.id = f.line_account_id
     WHERE (? IS NULL OR f.line_account_id = ?)
     GROUP BY identity_key
  ), wallet AS (
    SELECT CASE
             WHEN COALESCE(ml.beneficiary_user_id, bf.user_id) IS NOT NULL
               THEN 'user:' || COALESCE(ml.beneficiary_user_id, bf.user_id)
             ELSE 'friend:' || ml.beneficiary_friend_id
           END AS identity_key,
           COALESCE(SUM(CASE WHEN ml.status = 'available' THEN ml.amount ELSE 0 END), 0) AS available,
           COALESCE(SUM(CASE WHEN ml.status = 'pending' THEN ml.amount ELSE 0 END), 0) AS pending,
           COALESCE(SUM(CASE WHEN ml.entry_type = 'grant' AND ml.amount > 0 THEN ml.amount ELSE 0 END), 0) AS lifetime_earned,
           COALESCE(SUM(CASE
             WHEN ml.status = 'available'
              AND (ml.source = 'tag_referral' OR json_extract(ml.metadata, '$.beneficiaryType') = 'referrer')
             THEN ml.amount ELSE 0 END), 0) AS referral_miles,
           COUNT(DISTINCT CASE
             WHEN ml.entry_type = 'grant'
              AND (ml.source = 'tag_referral' OR json_extract(ml.metadata, '$.beneficiaryType') = 'referrer')
             THEN COALESCE(json_extract(ml.metadata, '$.referredUserId'), json_extract(ml.metadata, '$.referredFriendId'))
             ELSE NULL END) AS quality_referral_count
      FROM mileage_ledger ml
      LEFT JOIN friends bf ON bf.id = ml.beneficiary_friend_id
     WHERE ml.program_id = 'default'
       AND (? IS NULL OR bf.line_account_id = ?)
     GROUP BY identity_key
  ), activity AS (
    SELECT CASE
             WHEN COALESCE(ee.actor_user_id, af.user_id) IS NOT NULL
               THEN 'user:' || COALESCE(ee.actor_user_id, af.user_id)
             ELSE 'friend:' || ee.actor_friend_id
           END AS identity_key,
           COUNT(*) AS action_count,
           SUM(CASE WHEN ee.event_type = 'message_received' THEN 1 ELSE 0 END) AS message_count,
           SUM(CASE WHEN ee.event_type = 'link_clicked' THEN 1 ELSE 0 END) AS link_click_count,
           SUM(CASE WHEN ee.event_type = 'form_submitted' THEN 1 ELSE 0 END) AS form_count,
           SUM(CASE WHEN ee.event_type = 'booking_created' THEN 1 ELSE 0 END) AS booking_count,
           SUM(CASE WHEN ee.source = 'webinar' THEN 1 ELSE 0 END) AS webinar_count,
           SUM(CASE WHEN ee.source = 'instagram' THEN 1 ELSE 0 END) AS instagram_count,
           MAX(ee.occurred_at) AS last_activity_at
      FROM engagement_events ee
      LEFT JOIN friends af ON af.id = ee.actor_friend_id
     WHERE ee.program_id = 'default'
       AND ee.actor_friend_id IS NOT NULL
       AND (? IS NULL OR af.line_account_id = ?)
     GROUP BY identity_key
  )`;

interface OverviewRow {
  identity_key: string;
  primary_friend_id: string;
  display_name: string;
  picture_url: string | null;
  account_count: number;
  account_names: string | null;
  available: number;
  pending: number;
  lifetime_earned: number;
  referral_miles: number;
  quality_referral_count: number;
  action_count: number;
  message_count: number;
  link_click_count: number;
  form_count: number;
  booking_count: number;
  webinar_count: number;
  instagram_count: number;
  following_days: number;
  unfollow_count: number;
  last_activity_at: string | null;
  filtered_count: number;
}

/** `GET /api/mileage/overview` の data。GET でも既定のプログラムを用意する */
export async function getMileageAdminOverview(options: MileageOverviewOptions) {
  await ensureDefaultMileageProgram();
  const { accountId, search, limit, offset } = options;
  const scope = [accountId, accountId, accountId, accountId, accountId, accountId];

  const rows = await db.all<OverviewRow>(
    rawSql(
      `${OVERVIEW_CTES}
       SELECT p.*, COALESCE(w.available, 0) AS available,
              COALESCE(w.pending, 0) AS pending,
              COALESCE(w.lifetime_earned, 0) AS lifetime_earned,
              COALESCE(w.referral_miles, 0) AS referral_miles,
              COALESCE(w.quality_referral_count, 0) AS quality_referral_count,
              COALESCE(a.action_count, 0) AS action_count,
              COALESCE(a.message_count, 0) AS message_count,
              COALESCE(a.link_click_count, 0) AS link_click_count,
              COALESCE(a.form_count, 0) AS form_count,
              COALESCE(a.booking_count, 0) AS booking_count,
              COALESCE(a.webinar_count, 0) AS webinar_count,
              COALESCE(a.instagram_count, 0) AS instagram_count,
              a.last_activity_at,
              COUNT(*) OVER() AS filtered_count
         FROM profiles p
         LEFT JOIN wallet w ON w.identity_key = p.identity_key
         LEFT JOIN activity a ON a.identity_key = p.identity_key
        WHERE (? = '' OR p.display_name LIKE '%' || ? || '%')
        ORDER BY available DESC, action_count DESC, p.display_name ASC
        LIMIT ? OFFSET ?`,
      [...scope, search, search, limit, offset],
    ),
  );

  const summary = await db.get<{ total_members: number; total_available: number; active_members_30d: number | null; total_actions: number }>(
    rawSql(
      `${OVERVIEW_CTES}
       SELECT COUNT(*) AS total_members,
              COALESCE(SUM(COALESCE(w.available, 0)), 0) AS total_available,
              SUM(CASE WHEN datetime(a.last_activity_at) >= datetime('now', '-30 days') THEN 1 ELSE 0 END) AS active_members_30d,
              COALESCE(SUM(COALESCE(a.action_count, 0)), 0) AS total_actions
         FROM profiles p
         LEFT JOIN wallet w ON w.identity_key = p.identity_key
         LEFT JOIN activity a ON a.identity_key = p.identity_key`,
      scope,
    ),
  );
  const queue = await db.get<{ queued_events: number }>(sql`
    SELECT COUNT(*) AS queued_events FROM mileage_event_queue
     WHERE status IN ('pending','processing','failed') AND attempts < 5`);

  return {
    summary: {
      totalMembers: Number(summary?.total_members ?? 0),
      totalAvailable: Number(summary?.total_available ?? 0),
      activeMembers30d: Number(summary?.active_members_30d ?? 0),
      totalActions: Number(summary?.total_actions ?? 0),
      queuedEvents: Number(queue?.queued_events ?? 0),
    },
    members: rows.map((row) => ({
      identityKey: row.identity_key,
      primaryFriendId: row.primary_friend_id,
      displayName: row.display_name,
      pictureUrl: row.picture_url,
      accountCount: Number(row.account_count),
      accountNames: row.account_names ? row.account_names.split(',') : [],
      available: Number(row.available),
      pending: Number(row.pending),
      lifetimeEarned: Number(row.lifetime_earned),
      referralMiles: Number(row.referral_miles),
      qualityReferralCount: Number(row.quality_referral_count),
      actionCount: Number(row.action_count),
      messageCount: Number(row.message_count),
      linkClickCount: Number(row.link_click_count),
      formCount: Number(row.form_count),
      bookingCount: Number(row.booking_count),
      webinarCount: Number(row.webinar_count),
      instagramCount: Number(row.instagram_count),
      followingDays: Number(row.following_days),
      unfollowCount: Number(row.unfollow_count),
      lastActivityAt: row.last_activity_at,
    })),
    pagination: { total: Number(rows[0]?.filtered_count ?? 0), limit, offset },
  };
}
