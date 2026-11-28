// 行動イベント（engagement_events）とマイルのキュー（mileage_event_queue）。
// 二重付与を防ぐのは engagement_events の UNIQUE(program_id, idempotency_key)。
import { db, sql } from 'void/db';
import { jstNow } from '../time';

export const DEFAULT_MILEAGE_PROGRAM_ID = 'default';

export interface EngagementEventRow {
  id: string;
  program_id: string;
  idempotency_key: string;
  event_type: string;
  source: string;
  source_event_id: string | null;
  actor_user_id: string | null;
  actor_friend_id: string | null;
  subject_user_id: string | null;
  subject_friend_id: string | null;
  identity_provider: string | null;
  identity_subject: string | null;
  metadata: string | null;
  occurred_at: string;
  created_at: string;
}

/**
 * 組み込みのプログラム `default` を用意する。bootstrap は行を入れないので、使う前に必ず通す
 * （INSERT OR IGNORE）。
 */
export async function ensureDefaultMileageProgram(): Promise<void> {
  const now = jstNow();
  await db.run(sql`
    INSERT OR IGNORE INTO mileage_programs (id, code, name, status, created_at, updated_at)
    VALUES (${DEFAULT_MILEAGE_PROGRAM_ID}, ${DEFAULT_MILEAGE_PROGRAM_ID}, 'Harnessマイル', 'active', ${now}, ${now})`);
}

export async function ensureBuiltInProgram(programId: string): Promise<void> {
  if (programId === DEFAULT_MILEAGE_PROGRAM_ID) await ensureDefaultMileageProgram();
}

export interface RecordEngagementEventInput {
  programId?: string;
  /** 元の行動ごとに変わらない値。同じキーの2回目は書かず、1回目の行を返す */
  idempotencyKey: string;
  eventType: string;
  source: string;
  sourceEventId?: string | null;
  actorUserId?: string | null;
  actorFriendId?: string | null;
  subjectUserId?: string | null;
  subjectFriendId?: string | null;
  identityProvider?: string | null;
  identitySubject?: string | null;
  metadata?: Record<string, unknown> | null;
  occurredAt?: string;
}

/** 行動を1回だけ残す。既にあれば、その行を返す */
export async function recordEngagementEvent(input: RecordEngagementEventInput): Promise<EngagementEventRow> {
  const now = jstNow();
  const programId = input.programId ?? DEFAULT_MILEAGE_PROGRAM_ID;
  await ensureBuiltInProgram(programId);
  await db.run(sql`
    INSERT OR IGNORE INTO engagement_events
      (id, program_id, idempotency_key, event_type, source, source_event_id,
       actor_user_id, actor_friend_id, subject_user_id, subject_friend_id,
       identity_provider, identity_subject, metadata, occurred_at, created_at)
    VALUES (${crypto.randomUUID()}, ${programId}, ${input.idempotencyKey}, ${input.eventType}, ${input.source},
            ${input.sourceEventId ?? null}, ${input.actorUserId ?? null}, ${input.actorFriendId ?? null},
            ${input.subjectUserId ?? null}, ${input.subjectFriendId ?? null}, ${input.identityProvider ?? null},
            ${input.identitySubject ?? null}, ${input.metadata ? JSON.stringify(input.metadata) : null},
            ${input.occurredAt ?? now}, ${now})`);
  const event = await db.get<EngagementEventRow>(sql`
    SELECT * FROM engagement_events WHERE program_id = ${programId} AND idempotency_key = ${input.idempotencyKey}`);
  if (!event) throw new Error('Failed to record engagement event');
  return event;
}

export interface EngagementEventInput {
  eventType: string;
  /** 経路（`line`、`line_relationship`、`tag`、`tracked_link`、`form` など） */
  source: string;
  /** 元の行動の ID。冪等キーは `<source>:<eventType>:<sourceEventId>` */
  sourceEventId: string;
  friendId: string;
  /** ルールの「対象ごとに1回」の対象（タグ、フォームなど） */
  subjectKey?: string | null;
  metadata?: Record<string, unknown> | null;
  occurredAt?: string;
}

/** 冪等キーの作り方。変えると過去の行と重なって二重付与になる */
export function engagementIdempotencyKey(input: Pick<EngagementEventInput, 'source' | 'eventType' | 'sourceEventId'>): string {
  return `${input.source}:${input.eventType}:${input.sourceEventId}`;
}

/**
 * 行動を残し、マイルの反映をキューに積む。
 * 台帳への反映は 5 分ごとの processPendingMileageEvents が行う。
 * 同じ `source`・`eventType`・`sourceEventId` を何度呼んでも行動は1行、キューも1行。
 */
export async function enqueueEngagementEvent(input: EngagementEventInput): Promise<EngagementEventRow> {
  const friend = await db.get<{ id: string; user_id: string | null }>(sql`
    SELECT id, user_id FROM friends WHERE id = ${input.friendId}`);
  if (!friend) throw new Error(`Mileage friend not found: ${input.friendId}`);
  const now = jstNow();
  const event = await recordEngagementEvent({
    idempotencyKey: engagementIdempotencyKey(input),
    eventType: input.eventType,
    source: input.source,
    sourceEventId: input.sourceEventId,
    actorUserId: friend.user_id,
    actorFriendId: friend.id,
    metadata: { ...(input.metadata ?? {}), ...(input.subjectKey ? { subjectKey: input.subjectKey } : {}) },
    occurredAt: input.occurredAt ?? now,
  });
  await db.run(sql`
    INSERT OR IGNORE INTO mileage_event_queue
      (engagement_event_id, status, attempts, available_at, created_at, updated_at)
    VALUES (${event.id}, 'pending', 0, ${now}, ${now}, ${now})`);
  return event;
}

/**
 * 利用者の操作を止めないための版。失敗はログだけ残して返す。
 * webhook の `friend_registered`・`message_received`、`/t` の `link_clicked` などから呼ぶ。
 */
export async function awardActivityMileage(input: EngagementEventInput): Promise<void> {
  try {
    await enqueueEngagementEvent(input);
  } catch (error) {
    console.error(`${input.eventType} mileage failed:`, error);
  }
}
