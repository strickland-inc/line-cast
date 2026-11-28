// マイルの台帳（mileage_ledger）へ1行を1回だけ書く。
// 062/063 の移行で入った過去の付与（idempotency_key が `history-mile:` の行）と重ならないよう、
// 同じ行動の過去の付与があれば書かずにそれを返す。
import { db } from 'void/db';
import { jstNow } from '../time';
import { DEFAULT_MILEAGE_PROGRAM_ID, ensureBuiltInProgram } from './events';
import { rawSql } from './raw';

export type MileageEntryType = 'grant' | 'reversal' | 'spend' | 'expiration' | 'adjustment';
export type MileageEntryStatus = 'pending' | 'available' | 'void';

export interface MileageLedgerRow {
  id: string;
  program_id: string;
  beneficiary_user_id: string | null;
  beneficiary_friend_id: string | null;
  engagement_event_id: string | null;
  mileage_rule_id: string | null;
  entry_type: MileageEntryType;
  status: MileageEntryStatus;
  amount: number;
  reason: string;
  source: string;
  source_event_id: string | null;
  idempotency_key: string;
  reverses_entry_id: string | null;
  metadata: string | null;
  occurred_at: string;
  created_at: string;
}

export interface PostMileageEntryInput {
  programId?: string;
  beneficiaryUserId?: string | null;
  beneficiaryFriendId?: string | null;
  engagementEventId?: string | null;
  mileageRuleId?: string | null;
  entryType: MileageEntryType;
  status?: MileageEntryStatus;
  amount: number;
  reason: string;
  source: string;
  sourceEventId?: string | null;
  idempotencyKey: string;
  reversesEntryId?: string | null;
  metadata?: Record<string, unknown> | null;
  occurredAt?: string;
}

/** 062/063 が移した組み込みルール。過去の付与と照らし合わせる対象 */
export const HISTORICAL_MILEAGE_RULES: ReadonlyMap<string, { eventType: string; sources: string[]; prefix: string; subject?: string }> =
  new Map(
    Object.entries({
      'builtin-message-received': { eventType: 'message_received', sources: ['line'], prefix: 'message' },
      'builtin-link-clicked': { eventType: 'link_clicked', sources: ['tracked_link'], prefix: 'link', subject: 'trackedLinkId' },
      'builtin-form-submitted': { eventType: 'form_submitted', sources: ['form'], prefix: 'form', subject: 'formId' },
      'builtin-booking-created': { eventType: 'booking_created', sources: ['booking', 'event_booking'], prefix: 'booking' },
      'builtin-webinar-watch-5m': { eventType: 'webinar_watch_5m', sources: ['webinar'], prefix: 'webinar:5m', subject: 'webinarId' },
      'builtin-webinar-watch-15m': { eventType: 'webinar_watch_15m', sources: ['webinar'], prefix: 'webinar:15m', subject: 'webinarId' },
      'builtin-webinar-completed': { eventType: 'webinar_completed', sources: ['webinar'], prefix: 'webinar:complete', subject: 'webinarId' },
      'builtin-webinar-cta-clicked': { eventType: 'webinar_cta_clicked', sources: ['webinar'], prefix: 'webinar:cta', subject: 'webinarId' },
      'builtin-instagram-line-returned': { eventType: 'instagram_line_returned', sources: ['instagram'], prefix: 'instagram:return', subject: 'igsid' },
    }),
  );

interface SqlFragment {
  sql: string;
  values: unknown[];
}

/** 今の実行時のキーと同じ形の付与だけを、過去の付与と照らし合わせる */
function legacyMileageCounterpart(input: PostMileageEntryInput, programId: string, occurredAt: string): SqlFragment | null {
  const rule = input.mileageRuleId ? HISTORICAL_MILEAGE_RULES.get(input.mileageRuleId) : undefined;
  const meta = input.metadata;
  if (
    programId !== DEFAULT_MILEAGE_PROGRAM_ID ||
    !rule ||
    input.entryType !== 'grant' ||
    input.amount <= 0 ||
    input.reversesEntryId ||
    !input.engagementEventId ||
    !rule.sources.includes(input.source) ||
    meta?.beneficiaryType !== 'actor' ||
    meta.ruleId !== input.mileageRuleId ||
    meta.eventType !== rule.eventType
  ) {
    return null;
  }

  const identity = input.beneficiaryUserId ? `user:${input.beneficiaryUserId}` : `friend:${input.beneficiaryFriendId}`;
  const subject = typeof meta.subjectKey === 'string' && meta.subjectKey ? meta.subjectKey : null;
  const prefix = `rule:${input.mileageRuleId}`;
  const subjectPrefix = `${prefix}:identity:${identity}`;
  const uniqueSubject = subject !== null && input.idempotencyKey === `${subjectPrefix}:subject:${subject}`;
  const uniqueDay = subject !== null && input.idempotencyKey === `${subjectPrefix}:day:${occurredAt.slice(0, 10)}:subject:${subject}`;
  if (!uniqueSubject && !uniqueDay && input.idempotencyKey !== `${prefix}:event:${input.engagementEventId}`) return null;

  // 過去の台帳は、対象を行動の側だけに持っていることがある
  const metadataValue = (key: string) => `COALESCE(
    json_extract(CASE WHEN json_valid(legacy.metadata) THEN legacy.metadata END, '$.${key}'),
    json_extract(CASE WHEN json_valid(event.metadata) THEN event.metadata END, '$.${key}'))`;
  let historicalSubject = rule.subject ? metadataValue(rule.subject) : 'NULL';
  if (rule.eventType === 'webinar_cta_clicked') {
    historicalSubject = `(${historicalSubject} || ':' || COALESCE(${metadataValue('ctaId')}, 'primary'))`;
  } else if (rule.eventType === 'instagram_line_returned') {
    historicalSubject = `COALESCE(${historicalSubject}, CASE WHEN event.identity_provider = 'instagram' THEN event.identity_subject END)`;
  }
  historicalSubject = `COALESCE(${metadataValue('subjectKey')}, ${historicalSubject})`;
  const historicalPrefix = input.source === 'event_booking' ? 'event-booking' : rule.prefix;
  const values: unknown[] = [
    input.beneficiaryFriendId ?? null,
    input.beneficiaryFriendId ?? null,
    input.beneficiaryUserId ?? null,
    programId,
    input.mileageRuleId,
    input.source,
    `history-mile:${historicalPrefix}:%`,
    input.sourceEventId ?? null,
  ];
  let actionMatch = 'legacy.source_event_id = ?';
  if (uniqueSubject || uniqueDay) {
    actionMatch += ` OR (${historicalSubject} = ?${uniqueDay ? ' AND substr(legacy.occurred_at, 1, 10) = ?' : ''})`;
    values.push(subject);
    if (uniqueDay) values.push(occurredAt.slice(0, 10));
  }
  return {
    sql: `FROM mileage_ledger legacy
      LEFT JOIN engagement_events event ON event.id = legacy.engagement_event_id AND event.program_id = legacy.program_id
      LEFT JOIN friends legacy_friend ON legacy_friend.id = legacy.beneficiary_friend_id
      CROSS JOIN (SELECT ? AS friend_id, COALESCE((SELECT user_id FROM friends WHERE id = ?), ?) AS user_id) beneficiary
      WHERE legacy.program_id = ? AND legacy.mileage_rule_id = ? AND legacy.source = ?
        AND legacy.entry_type = 'grant' AND legacy.idempotency_key LIKE ?
        AND (legacy.beneficiary_friend_id = beneficiary.friend_id
             OR (beneficiary.user_id IS NOT NULL
                 AND (legacy.beneficiary_user_id = beneficiary.user_id OR legacy_friend.user_id = beneficiary.user_id)))
        AND (${actionMatch})`,
    values,
  };
}

/** 1日の上限。INSERT の条件に入れ、同時に走っても上限を越えない */
export interface MileageDailyCap {
  sql: string;
  values: unknown[];
  limit: number;
}

export class MileageDailyCapReached extends Error {
  constructor() {
    super('Mileage daily cap reached');
    this.name = 'MileageDailyCapReached';
  }
}

/** 台帳に1行を1回だけ書く。同じ冪等キーの行があれば、それを返す */
export async function postMileageEntry(input: PostMileageEntryInput, dailyCap?: MileageDailyCap): Promise<MileageLedgerRow> {
  if (!Number.isInteger(input.amount) || input.amount === 0) {
    throw new Error('Mileage amount must be a non-zero integer');
  }
  if (!input.beneficiaryUserId && !input.beneficiaryFriendId) {
    throw new Error('Mileage beneficiary is required');
  }
  const now = jstNow();
  const programId = input.programId ?? DEFAULT_MILEAGE_PROGRAM_ID;
  await ensureBuiltInProgram(programId);
  const occurredAt = input.occurredAt ?? now;
  const legacy = legacyMileageCounterpart(input, programId, occurredAt);
  const predicates = [
    ...(legacy ? [`NOT EXISTS (SELECT 1 ${legacy.sql})`] : []),
    ...(dailyCap ? [`(${dailyCap.sql}) < ?`] : []),
  ];
  await db.run(
    rawSql(
      `INSERT OR IGNORE INTO mileage_ledger
         (id, program_id, beneficiary_user_id, beneficiary_friend_id,
          engagement_event_id, mileage_rule_id, entry_type, status, amount, reason, source,
          source_event_id, idempotency_key, reverses_entry_id, metadata,
          occurred_at, created_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       ${predicates.length ? `WHERE ${predicates.join(' AND ')}` : ''}`,
      [
        crypto.randomUUID(),
        programId,
        input.beneficiaryUserId ?? null,
        input.beneficiaryFriendId ?? null,
        input.engagementEventId ?? null,
        input.mileageRuleId ?? null,
        input.entryType,
        input.status ?? 'available',
        input.amount,
        input.reason,
        input.source,
        input.sourceEventId ?? null,
        input.idempotencyKey,
        input.reversesEntryId ?? null,
        input.metadata ? JSON.stringify(input.metadata) : null,
        occurredAt,
        now,
        ...(legacy?.values ?? []),
        ...(dailyCap ? [...dailyCap.values, dailyCap.limit] : []),
      ],
    ),
  );

  let entry = await db.get<MileageLedgerRow>(
    rawSql('SELECT * FROM mileage_ledger WHERE program_id = ? AND idempotency_key = ?', [programId, input.idempotencyKey]),
  );
  if (!entry && legacy) {
    entry = await db.get<MileageLedgerRow>(
      rawSql(`SELECT legacy.* ${legacy.sql} ORDER BY legacy.created_at, legacy.id LIMIT 1`, legacy.values),
    );
  }
  if (!entry && dailyCap) {
    const count = await db.get<{ action_count: number }>(rawSql(dailyCap.sql, dailyCap.values));
    if (count && count.action_count >= dailyCap.limit) throw new MileageDailyCapReached();
  }
  if (!entry) throw new Error('Failed to post mileage entry');
  return entry;
}
