// 行動1件にマイルのルールを当てて台帳に書く。
// キューの処理（queue.ts）から呼ぶ。上限は users.id で数えるので、アカウントを替えても上限は戻らない。
import { db } from 'void/db';
import { jstNow } from '../time';
import { DEFAULT_MILEAGE_PROGRAM_ID, engagementIdempotencyKey, recordEngagementEvent, type EngagementEventInput, type EngagementEventRow } from './events';
import {
  HISTORICAL_MILEAGE_RULES,
  MileageDailyCapReached,
  postMileageEntry,
  type MileageDailyCap,
  type MileageLedgerRow,
} from './ledger';
import { rawSql } from './raw';

export interface MileageRuleRow {
  id: string;
  program_id: string;
  name: string;
  event_type: string;
  source: string | null;
  amount: number;
  initial_status: 'pending' | 'available';
  conditions: string | null;
  is_active: number;
  created_at: string;
  updated_at: string;
  valid_from: string | null;
  valid_until: string | null;
}

export interface MileageRuleConditions {
  /** 同じ人の1日の付与回数の上限 */
  dailyCapActions?: number;
  /** subjectKey ごとに1回 */
  uniquePerSubject?: boolean;
  /** subjectKey ごと、1日に1回 */
  uniquePerSubjectPerDay?: boolean;
  /** 倍率のタグを掛けない（登録や継続の固定ボーナス） */
  ignoreMultiplier?: boolean;
  /** 付与先。`referrer` はアフィリエイトのリンクで紹介した人 */
  beneficiary?: 'actor' | 'referrer';
  /** 紹介された人ごとに1回 */
  uniquePerReferredFriend?: boolean;
  /** 紹介された人と subjectKey ごとに1回 */
  uniquePerReferredFriendPerSubject?: boolean;
}

/** 062/063 の移行で保留した過去の付与（`_line_harness_legacy_mileage_claims` の行） */
export interface LegacyMileageClaim {
  migration_name: string;
  mileage_rule_id: string;
  rule_snapshot: string;
}

export interface Multiplier {
  bps: number;
  tagId: string | null;
  tagName: string | null;
}

interface Referrer {
  affiliateId: string;
  refCode: string;
  friendId: string;
  userId: string | null;
}

async function getMileageRuleById(id: string): Promise<MileageRuleRow | null> {
  return (await db.get<MileageRuleRow>(rawSql('SELECT * FROM mileage_rules WHERE id = ?', [id]))) ?? null;
}

/** 紹介した人。初回登録の前後1日のアフィリエイトの記録から、結ばれた行も含めて探す。本人の紹介は除く */
async function resolveReferrer(referredFriendId: string): Promise<Referrer | null> {
  const row = await db.get<{ affiliate_id: string; ref_code: string; referrer_friend_id: string; referrer_user_id: string | null }>(
    rawSql(
      `WITH origin AS (
         SELECT user_id FROM friends WHERE id = ?
       ), referred_friends AS (
         SELECT f.id, f.user_id, f.created_at
           FROM friends f
           LEFT JOIN origin o ON 1 = 1
          WHERE f.id = ? OR (o.user_id IS NOT NULL AND f.user_id = o.user_id)
       )
       SELECT a.id AS affiliate_id, al.ref_code,
              a.friend_id AS referrer_friend_id,
              referrer.user_id AS referrer_user_id
         FROM referred_friends referred
         JOIN ref_tracking rt ON rt.friend_id = referred.id
         JOIN affiliate_links al ON al.ref_code = rt.ref_code
         JOIN affiliates a ON a.id = al.affiliate_id
         JOIN friends referrer ON referrer.id = a.friend_id
        WHERE julianday(rt.created_at) >= julianday(referred.created_at) - 1
          AND julianday(rt.created_at) <= julianday(referred.created_at) + 1
          AND a.friend_id != referred.id
          AND (referred.user_id IS NULL OR referrer.user_id IS NULL
               OR referrer.user_id != referred.user_id)
        ORDER BY julianday(rt.created_at) DESC, rt.id DESC
        LIMIT 1`,
      [referredFriendId, referredFriendId],
    ),
  );
  return row
    ? { affiliateId: row.affiliate_id, refCode: row.ref_code, friendId: row.referrer_friend_id, userId: row.referrer_user_id }
    : null;
}

/** 倍率。行動の時点で付いていたタグのうち、優先度の高いもの。無ければ 10000（1倍） */
export async function resolveMileageMultiplier(friendId: string, occurredAt: string): Promise<Multiplier> {
  const row = await db.get<{ bps: number; tag_id: string; tag_name: string }>(
    rawSql(
      `WITH identity AS (SELECT user_id FROM friends WHERE id = ?)
       SELECT t.mileage_multiplier_bps AS bps, t.id AS tag_id, t.name AS tag_name
         FROM friend_tags ft
         JOIN friends f ON f.id = ft.friend_id
         JOIN tags t ON t.id = ft.tag_id
         LEFT JOIN identity i ON 1 = 1
        WHERE t.mileage_multiplier_bps IS NOT NULL
          AND ft.assigned_at <= ?
          AND (f.id = ? OR (i.user_id IS NOT NULL AND f.user_id = i.user_id))
        ORDER BY t.mileage_multiplier_priority DESC, ft.assigned_at DESC, t.id ASC
        LIMIT 1`,
      [friendId, occurredAt, friendId],
    ),
  );
  return row ? { bps: Number(row.bps), tagId: row.tag_id, tagName: row.tag_name } : { bps: 10000, tagId: null, tagName: null };
}

const LEGACY_MIGRATION_RULES: Record<string, string[]> = {
  '062_mileage_admin_and_activity_rules.sql': [
    'builtin-message-received',
    'builtin-link-clicked',
    'builtin-form-submitted',
    'builtin-booking-created',
  ],
  '063_webinar_instagram_mileage.sql': [
    'builtin-webinar-watch-5m',
    'builtin-webinar-watch-15m',
    'builtin-webinar-completed',
    'builtin-webinar-cta-clicked',
    'builtin-instagram-line-returned',
  ],
};

async function verifyLegacyClaim(claim: LegacyMileageClaim, input: EngagementEventInput, occurredAt: string): Promise<void> {
  if (!LEGACY_MIGRATION_RULES[claim.migration_name]?.includes(claim.mileage_rule_id)) {
    throw new Error('Historical mileage claim has an unsupported migration or rule');
  }
  const rule = await getMileageRuleById(claim.mileage_rule_id);
  let snapshot: Record<string, unknown> | null = null;
  try {
    snapshot = JSON.parse(claim.rule_snapshot) as Record<string, unknown>;
  } catch {
    // 下で拒む
  }
  const keys = ['amount', 'initial_status', 'conditions', 'source', 'event_type', 'is_active', 'valid_from', 'valid_until'] as const;
  if (
    !rule ||
    rule.program_id !== DEFAULT_MILEAGE_PROGRAM_ID ||
    !snapshot ||
    typeof snapshot !== 'object' ||
    keys.some((key) => !Object.prototype.hasOwnProperty.call(snapshot, key) || snapshot![key] !== rule[key])
  ) {
    throw new Error('Historical mileage policy changed since migration; review the held claim before retrying');
  }
  if (
    rule.is_active !== 1 ||
    rule.event_type !== input.eventType ||
    (rule.source !== null && rule.source !== input.source) ||
    (rule.valid_from !== null && rule.valid_from > occurredAt) ||
    (rule.valid_until !== null && rule.valid_until < occurredAt)
  ) {
    throw new Error('Historical mileage claim does not match an eligible rule');
  }
}

function parseConditions(raw: string | null): MileageRuleConditions {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as MileageRuleConditions;
  } catch {
    return {};
  }
}

/** 行動1件に、合うルールを全部1回ずつ当てる */
export async function projectMileageEvent(
  input: EngagementEventInput,
  historicalClaim?: LegacyMileageClaim | null,
): Promise<{ event: EngagementEventRow; granted: MileageLedgerRow[] }> {
  const friend = await db.get<{ id: string; user_id: string | null }>(rawSql('SELECT id, user_id FROM friends WHERE id = ?', [input.friendId]));
  if (!friend) throw new Error(`Mileage friend not found: ${input.friendId}`);

  const occurredAt = input.occurredAt ?? jstNow();
  if (historicalClaim) await verifyLegacyClaim(historicalClaim, input, occurredAt);
  const metadata = { ...(input.metadata ?? {}), ...(input.subjectKey ? { subjectKey: input.subjectKey } : {}) };
  const event = await recordEngagementEvent({
    idempotencyKey: engagementIdempotencyKey(input),
    eventType: input.eventType,
    source: input.source,
    sourceEventId: input.sourceEventId,
    actorUserId: friend.user_id,
    actorFriendId: friend.id,
    metadata,
    occurredAt,
  });

  const rules = await db.all<MileageRuleRow>(
    rawSql(
      `SELECT * FROM mileage_rules
        WHERE program_id = 'default'
          AND event_type = ?
          AND (source IS NULL OR source = ?)
          AND is_active = 1
          AND (valid_from IS NULL OR valid_from <= ?)
          AND (valid_until IS NULL OR valid_until >= ?)
          AND (? IS NULL OR id = ?)
        ORDER BY created_at ASC, id ASC`,
      [
        input.eventType,
        input.source,
        occurredAt,
        occurredAt,
        historicalClaim?.mileage_rule_id ?? null,
        historicalClaim?.mileage_rule_id ?? null,
      ],
    ),
  );

  const identityKey = friend.user_id ? `user:${friend.user_id}` : `friend:${friend.id}`;
  const granted: MileageLedgerRow[] = [];
  const actorMultiplier = await resolveMileageMultiplier(friend.id, occurredAt);
  let referrerPromise: Promise<Referrer | null> | null = null;
  const getReferrer = () => (referrerPromise ??= resolveReferrer(friend.id));

  // タグそのものに付けたマイル（tags.mileage_reward・referral_mileage_reward）
  if (input.eventType === 'tag_added' && input.subjectKey) {
    const tag = await db.get<{ id: string; name: string; mileage_reward: number; referral_mileage_reward: number }>(
      rawSql('SELECT id, name, mileage_reward, referral_mileage_reward FROM tags WHERE id = ?', [input.subjectKey]),
    );
    if (tag && Number(tag.mileage_reward) > 0) {
      granted.push(
        await postMileageEntry({
          beneficiaryUserId: friend.user_id,
          beneficiaryFriendId: friend.id,
          engagementEventId: event.id,
          entryType: 'grant',
          status: 'available',
          amount: Number(tag.mileage_reward),
          reason: `タグ「${tag.name}」獲得`,
          source: 'tag',
          sourceEventId: input.sourceEventId,
          idempotencyKey: `tag-reward:identity:${identityKey}:tag:${tag.id}`,
          metadata: { tagId: tag.id, eventType: input.eventType },
          occurredAt,
        }),
      );
    }
    if (tag && Number(tag.referral_mileage_reward) > 0) {
      const referrer = await getReferrer();
      if (referrer) {
        const referrerIdentityKey = referrer.userId ? `user:${referrer.userId}` : `friend:${referrer.friendId}`;
        granted.push(
          await postMileageEntry({
            beneficiaryUserId: referrer.userId,
            beneficiaryFriendId: referrer.friendId,
            engagementEventId: event.id,
            entryType: 'grant',
            status: 'available',
            amount: Number(tag.referral_mileage_reward),
            reason: `紹介した友だちがタグ「${tag.name}」を獲得`,
            source: 'tag_referral',
            sourceEventId: input.sourceEventId,
            idempotencyKey: `tag-referral:referrer:${referrerIdentityKey}:referred:${identityKey}:tag:${tag.id}`,
            metadata: {
              tagId: tag.id,
              eventType: input.eventType,
              beneficiaryType: 'referrer',
              affiliateId: referrer.affiliateId,
              refCode: referrer.refCode,
              referredFriendId: friend.id,
              referredUserId: friend.user_id,
            },
            occurredAt,
          }),
        );
      }
    }
  }

  for (const rule of rules) {
    const conditions = parseConditions(rule.conditions);
    const referrer = conditions.beneficiary === 'referrer' ? await getReferrer() : null;
    if (conditions.beneficiary === 'referrer' && !referrer) continue;
    const beneficiaryFriendId = referrer?.friendId ?? friend.id;
    const beneficiaryUserId = referrer?.userId ?? friend.user_id;
    const beneficiaryIdentityKey = beneficiaryUserId ? `user:${beneficiaryUserId}` : `friend:${beneficiaryFriendId}`;
    const multiplier =
      conditions.beneficiary === 'referrer' ? await resolveMileageMultiplier(beneficiaryFriendId, occurredAt) : actorMultiplier;

    if (historicalClaim && !conditions.ignoreMultiplier && multiplier.bps !== 10000) {
      throw new Error('Historical mileage multiplier changed since migration; review the held claim before retrying');
    }

    let atomicDailyCap: MileageDailyCap | undefined;
    if (conditions.dailyCapActions && conditions.dailyCapActions > 0) {
      const historicalRule = HISTORICAL_MILEAGE_RULES.get(rule.id);
      const includeLinkedHistory =
        rule.program_id === DEFAULT_MILEAGE_PROGRAM_ID &&
        conditions.beneficiary !== 'referrer' &&
        historicalRule?.eventType === input.eventType &&
        historicalRule.sources.includes(input.source);
      const cap: MileageDailyCap = {
        sql: `SELECT COUNT(*) AS action_count
             FROM mileage_ledger ml
            WHERE ml.program_id = ?
              AND ml.mileage_rule_id = ?
              AND ml.entry_type = 'grant'
              AND ml.status != 'void'
              AND substr(ml.occurred_at, 1, 10) = substr(?, 1, 10)
              AND ((? IS NOT NULL AND ml.beneficiary_user_id = ?)
                   OR (? IS NULL AND ml.beneficiary_friend_id = ?)
                   OR (? = 1 AND ml.idempotency_key LIKE 'history-mile:%' AND EXISTS (
                     SELECT 1 FROM friends historical_friend
                      WHERE historical_friend.id = ml.beneficiary_friend_id AND historical_friend.user_id = ?
                   )))`,
        values: [
          rule.program_id,
          rule.id,
          occurredAt,
          beneficiaryUserId,
          beneficiaryUserId,
          beneficiaryUserId,
          beneficiaryFriendId,
          includeLinkedHistory ? 1 : 0,
          beneficiaryUserId,
        ],
        // 古い JSON が文字列で持っていても、数で比べる
        limit: Number(conditions.dailyCapActions),
      };
      const capRow = await db.get<{ action_count: number }>(rawSql(cap.sql, cap.values));
      if (rule.program_id === DEFAULT_MILEAGE_PROGRAM_ID && rule.id.startsWith('builtin-') && conditions.beneficiary !== 'referrer') {
        atomicDailyCap = cap;
      }
      if ((capRow?.action_count ?? 0) >= conditions.dailyCapActions) continue;
    }

    const idempotencyKey =
      conditions.uniquePerReferredFriendPerSubject && input.subjectKey
        ? `rule:${rule.id}:referrer:${beneficiaryIdentityKey}:referred:${identityKey}:subject:${input.subjectKey}`
        : conditions.uniquePerReferredFriend
          ? `rule:${rule.id}:referrer:${beneficiaryIdentityKey}:referred:${identityKey}`
          : conditions.uniquePerSubject && input.subjectKey
            ? `rule:${rule.id}:identity:${beneficiaryIdentityKey}:subject:${input.subjectKey}`
            : conditions.uniquePerSubjectPerDay && input.subjectKey
              ? `rule:${rule.id}:identity:${beneficiaryIdentityKey}:day:${occurredAt.slice(0, 10)}:subject:${input.subjectKey}`
              : `rule:${rule.id}:event:${event.id}`;
    try {
      granted.push(
        await postMileageEntry(
          {
            programId: rule.program_id,
            beneficiaryUserId,
            beneficiaryFriendId,
            engagementEventId: event.id,
            mileageRuleId: rule.id,
            entryType: 'grant',
            status: rule.initial_status,
            amount: conditions.ignoreMultiplier ? rule.amount : Math.max(1, Math.round((rule.amount * multiplier.bps) / 10000)),
            reason: rule.name,
            source: input.source,
            sourceEventId: input.sourceEventId,
            idempotencyKey,
            metadata: {
              ...metadata,
              ruleId: rule.id,
              eventType: input.eventType,
              baseAmount: rule.amount,
              multiplierBps: multiplier.bps,
              multiplierTagId: multiplier.tagId,
              multiplierTagName: multiplier.tagName,
              beneficiaryType: conditions.beneficiary ?? 'actor',
              ...(referrer
                ? {
                    affiliateId: referrer.affiliateId,
                    refCode: referrer.refCode,
                    referredFriendId: friend.id,
                    referredUserId: friend.user_id,
                  }
                : {}),
            },
            occurredAt,
          },
          atomicDailyCap,
        ),
      );
    } catch (error) {
      if (!(error instanceof MileageDailyCapReached)) throw error;
    }
  }
  return { event, granted };
}
