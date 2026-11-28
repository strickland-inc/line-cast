// 一斉配信の route の処理。
import { broadcastInsights, broadcasts, friends } from '@schema';
import { db, eq, inArray } from 'void/db';
import type { AuthenticatedStaff } from '../auth/types';
import { getTestRecipientIds } from '../accounts/settings';
import { ApiError } from '../http';
import { getLineAccount } from '../line/accounts';
import { LineClient } from '../line/client';
import { sendAndLog } from '../line/send';
import { buildMessage } from '../messages/build';
import { assertNoUnresolvedBroadcastVariables, hasRecipientVariables, renderBroadcastMessageContent } from '../messages/render';
import { autoTrackContent } from '../messages/tracking';
import { getQuotaUsage, monthStartJst, quotaConfig, wouldExceedMonthlyQuota, type QuotaUsage } from '../platform/quota';
import { LinePlanQuotaError } from '../platform/quota-alert';
import { activeDedupBreakdown, computeDedupBroadcastPreview } from './dedup';
import { BroadcastDeliveryError, BroadcastSenderError, resolveSenderForBroadcast } from './errors';
import {
  claimForSend,
  claimIntoQueue,
  deleteBroadcastRow,
  getBroadcastById,
  insertBroadcast,
  parseJsonArray,
  serializeBroadcast,
  type BroadcastRow,
  type SerializedBroadcast,
} from './repo';
import { estimateSendAudience } from './scheduled';
import {
  accountPart,
  buildSegmentWhere,
  countAudience,
  FOLLOWING,
  isValidSegmentCondition,
  markerConditions,
  personalizedAudienceParts,
  queuedAudienceParts,
  type SegmentCondition,
  type SqlPart,
} from './segment';
import {
  BroadcastConfigError,
  countAllTargetFollowers,
  missingNameMessage,
  processBroadcastSend,
  SEGMENT_REQUIRED_MESSAGE,
  tagRecipients,
  unsupportedVariablesMessage,
} from './send';
import { realSleep } from '../jobs/context';
import { rawSql } from '../mileage/raw';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MESSAGE_TYPES = ['text', 'image', 'flex'] as const;
const TARGET_TYPES = ['all', 'tag', 'segment', 'multi-account-dedup'] as const;
const ALREADY_SENDING = 'Broadcast is already sent or sending';
const INVALID_SEGMENT = 'Invalid segment conditions';
/** 一斉配信の送信と予約は owner・admin */
const SCHEDULE_FORBIDDEN = 'この操作にはowner権限が必要です';

export async function readJson(req: { json(): Promise<unknown> }): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new ApiError(400, 'Invalid JSON body');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'Invalid JSON body');
  return body as Record<string, unknown>;
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function assertSchedulingRole(staff: AuthenticatedStaff, scheduledAt: unknown): void {
  if (scheduledAt && staff.role === 'staff') throw new ApiError(403, SCHEDULE_FORBIDDEN);
}

/** 保存する条件。undefined は触らない、null は消す。形が誤っていれば 400 */
function readSegmentConditions(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!isValidSegmentCondition(value)) throw new ApiError(400, INVALID_SEGMENT);
  return JSON.stringify(value);
}

function assertEnum<T extends string>(value: unknown, allowed: readonly T[], message: string): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) throw new ApiError(400, message);
  return value as T;
}

// ─── 作成 ────────────────────────────────────────────────────────────────────

interface CreateInput {
  title: string;
  messageType: BroadcastRow['messageType'];
  messageContent: string;
  targetType: BroadcastRow['targetType'];
  targetTagId: string | null;
  scheduledAt: string | null;
  lineAccountId: string | null;
  altText: string | null;
  accountIds?: string[];
  dedupPriority?: string[];
  trackLinks?: boolean;
  segmentConditions: string | null;
}

function sameCreateRequest(existing: BroadcastRow, input: CreateInput): boolean {
  return (
    existing.title === input.title &&
    existing.messageType === input.messageType &&
    existing.messageContent === input.messageContent &&
    existing.targetType === input.targetType &&
    existing.targetTagId === input.targetTagId &&
    existing.scheduledAt === input.scheduledAt &&
    (existing.lineAccountId ?? null) === input.lineAccountId &&
    (existing.altText ?? null) === input.altText &&
    JSON.stringify(parseJsonArray(existing.accountIds) ?? []) === JSON.stringify(input.accountIds ?? []) &&
    JSON.stringify(parseJsonArray(existing.dedupPriority) ?? []) === JSON.stringify(input.dedupPriority ?? []) &&
    existing.trackLinks === (input.trackLinks === false ? 0 : 1) &&
    (existing.segmentConditions ?? null) === input.segmentConditions
  );
}

export type CreateOutcome = { status: 201 | 200; replayed: boolean; data: SerializedBroadcast };

/**
 * `POST /api/broadcasts`。`Idempotency-Key`（UUID）はそのまま id になる。同じ鍵で中身が同じなら 200 と
 * `Idempotency-Replayed: true`、違えば 409。`segmentConditions` を受けて保存する。
 */
export async function createBroadcastFromRequest(
  staff: AuthenticatedStaff,
  rawKey: string | undefined,
  body: Record<string, unknown>,
): Promise<CreateOutcome> {
  const key = rawKey?.trim() || undefined;
  if (key && !UUID_PATTERN.test(key)) throw new ApiError(400, 'Idempotency-Key must be a UUID');
  if (!body.title || !body.messageType || !body.messageContent || !body.targetType) {
    throw new ApiError(400, 'title, messageType, messageContent, and targetType are required');
  }
  if (typeof body.title !== 'string' || typeof body.messageContent !== 'string') {
    throw new ApiError(400, 'title, messageType, messageContent, and targetType are required');
  }
  const messageType = assertEnum(body.messageType, MESSAGE_TYPES, 'messageType must be one of text, image, flex');
  const targetType = assertEnum(body.targetType, TARGET_TYPES, 'targetType must be one of all, tag, segment, multi-account-dedup');
  const variableError = unsupportedVariablesMessage(body.messageContent);
  if (variableError) throw new ApiError(400, variableError);
  if (targetType === 'tag' && !body.targetTagId) throw new ApiError(400, 'targetTagId is required when targetType is "tag"');

  let accountIds: string[] | undefined;
  let dedupPriority: string[] | undefined;
  if (targetType === 'multi-account-dedup') {
    if (!Array.isArray(body.accountIds) || body.accountIds.length < 1) {
      throw new ApiError(400, 'accountIds (length >= 1) required for multi-account-dedup');
    }
    if (!Array.isArray(body.dedupPriority)) throw new ApiError(400, 'dedupPriority (array, may be empty) required for multi-account-dedup');
    accountIds = body.accountIds as string[];
    dedupPriority = (body.dedupPriority as unknown[]).filter((id): id is string => typeof id === 'string' && accountIds!.includes(id));
  } else {
    accountIds = Array.isArray(body.accountIds) ? (body.accountIds as string[]) : undefined;
    dedupPriority = Array.isArray(body.dedupPriority) ? (body.dedupPriority as string[]) : undefined;
  }
  assertSchedulingRole(staff, body.scheduledAt);

  const input: CreateInput = {
    title: body.title,
    messageType,
    messageContent: body.messageContent,
    targetType,
    targetTagId: optionalString(body.targetTagId),
    scheduledAt: optionalString(body.scheduledAt),
    lineAccountId: optionalString(body.lineAccountId),
    altText: optionalString(body.altText),
    accountIds,
    dedupPriority,
    trackLinks: typeof body.trackLinks === 'boolean' ? body.trackLinks : undefined,
    segmentConditions: readSegmentConditions(body.segmentConditions) ?? null,
  };

  const replay = async (): Promise<CreateOutcome | null> => {
    if (!key) return null;
    const existing = await getBroadcastById(key);
    if (!existing) return null;
    if (!sameCreateRequest(existing, input)) throw new ApiError(409, 'Idempotency-Key was already used with a different request');
    return { status: 200, replayed: true, data: serializeBroadcast(existing) };
  };

  const replayed = await replay();
  if (replayed) return replayed;
  try {
    const row = await insertBroadcast({ id: key, ...input });
    return { status: 201, replayed: false, data: serializeBroadcast(row) };
  } catch (error) {
    // 同時の再送は主キーで1つだけが勝つ。負けた側は再生として返す
    const raced = await replay();
    if (raced) return raced;
    throw error;
  }
}

// ─── 編集と削除 ──────────────────────────────────────────────────────────────

/**
 * 今月の全員配信の行は、月間上限があるあいだ使用量の記録そのもの（宛先ごとの記録が無い）。消すと使った量が消えるので
 * PUT も DELETE も拒む。
 */
export function isLockedUsageRecord(existing: BroadcastRow | null, now: Date = new Date()): boolean {
  if (quotaConfig().monthlyMessagesMax === 0) return false;
  if (!existing || existing.targetType !== 'all') return false;
  return existing.lineRequestId != null && typeof existing.sentAt === 'string' && existing.sentAt >= monthStartJst(now);
}

/**
 * `PUT /api/broadcasts/:id`。下書きと予約だけ。scheduledAt が値なら scheduled、null なら draft。
 * 送り直しに備えて進捗の列と insight を消す。`segmentConditions` を保存する（null で消す）。
 */
export async function updateBroadcastFromRequest(staff: AuthenticatedStaff, id: string, body: Record<string, unknown>): Promise<SerializedBroadcast | null> {
  const existing = await getBroadcastById(id);
  if (!existing) throw new ApiError(404, 'Broadcast not found');
  if (isLockedUsageRecord(existing)) throw new ApiError(403, 'usage_record_locked');
  if (existing.status !== 'draft' && existing.status !== 'scheduled') {
    throw new ApiError(400, 'Only draft or scheduled broadcasts can be updated');
  }
  if (body.messageContent !== undefined) {
    if (typeof body.messageContent !== 'string') throw new ApiError(400, 'messageContent must be a string');
    const variableError = unsupportedVariablesMessage(body.messageContent);
    if (variableError) throw new ApiError(400, variableError);
  }
  assertSchedulingRole(staff, body.scheduledAt);

  const set: Partial<typeof broadcasts.$inferInsert> = {
    dedupProgress: null,
    batchLockAt: null,
    successCount: 0,
    failedAccountIds: null,
    sentAt: null,
    aggregationUnit: null,
    lineRequestId: null,
  };
  if (typeof body.title === 'string') set.title = body.title;
  if (body.messageType !== undefined) set.messageType = assertEnum(body.messageType, MESSAGE_TYPES, 'messageType must be one of text, image, flex');
  if (typeof body.messageContent === 'string') set.messageContent = body.messageContent;
  if (body.targetType !== undefined) {
    set.targetType = assertEnum(body.targetType, TARGET_TYPES, 'targetType must be one of all, tag, segment, multi-account-dedup');
  }
  if (body.targetTagId !== undefined) set.targetTagId = optionalString(body.targetTagId);
  if (body.scheduledAt !== undefined) {
    set.scheduledAt = optionalString(body.scheduledAt);
    set.status = set.scheduledAt ? 'scheduled' : 'draft';
  }
  if (typeof body.trackLinks === 'boolean') set.trackLinks = body.trackLinks ? 1 : 0;
  const segment = readSegmentConditions(body.segmentConditions);
  if (segment !== undefined) set.segmentConditions = segment;

  await db.batch([
    db.update(broadcasts).set(set).where(eq(broadcasts.id, id)),
    // 前の送信の insight を消す（残すと送り直しで新しい pending 行が作られない）
    db.delete(broadcastInsights).where(eq(broadcastInsights.broadcastId, id)),
  ]);
  const updated = await getBroadcastById(id);
  return updated ? serializeBroadcast(updated) : null;
}

/** `DELETE /api/broadcasts/:id`。無くても成功。状態は見ない */
export async function deleteBroadcastFromRequest(id: string): Promise<void> {
  if (quotaConfig().monthlyMessagesMax > 0 && isLockedUsageRecord(await getBroadcastById(id))) {
    throw new ApiError(403, 'usage_record_locked');
  }
  await deleteBroadcastRow(id);
}

// ─── 送信 ────────────────────────────────────────────────────────────────────

export type SendOutcome =
  | { kind: 'sent'; data: SerializedBroadcast | null }
  | { kind: 'queued'; data: unknown; message: string }
  | { kind: 'quota-exceeded'; quota: QuotaUsage }
  | { kind: 'error'; status: 400 | 403 | 404 | 409 | 502; error: string };

export interface SendContext {
  /** queue をすぐに裏で進める（waitUntil）。無ければ次の cron が拾う */
  kickQueue: () => void;
  workerUrl: string | undefined;
}

async function serialized(id: string): Promise<SerializedBroadcast | null> {
  const row = await getBroadcastById(id);
  return row ? serializeBroadcast(row) : null;
}

/**
 * `POST /api/broadcasts/:id/send`。
 * queue へ移すもの: 差し込み（`{{name}}`）、重複除外、保存した条件、segment、tag で 501 人以上。
 * それ以外（tag 500 人以下、all）はこの要求の中で送る。
 */
export async function sendBroadcastNow(id: string, ctx: SendContext): Promise<SendOutcome> {
  const existing = await getBroadcastById(id);
  if (!existing) return { kind: 'error', status: 404, error: 'Broadcast not found' };
  if (existing.status !== 'draft' && existing.status !== 'scheduled') return { kind: 'error', status: 409, error: ALREADY_SENDING };

  try {
    const sender = await resolveSenderForBroadcast(existing);
    const variableError = unsupportedVariablesMessage(existing.messageContent);
    if (variableError) return { kind: 'error', status: 400, error: variableError };
    if (existing.targetType === 'segment' && !existing.segmentConditions) return { kind: 'error', status: 400, error: SEGMENT_REQUIRED_MESSAGE };

    const quota = await getQuotaUsage();
    if (quota.exceeded) return { kind: 'quota-exceeded', quota };
    const personalized = hasRecipientVariables(existing.messageContent);
    const overLimit = (estimate: number | null) => quota.monthlyMessages.max > 0 && wouldExceedMonthlyQuota(quota, estimate);

    if (existing.targetType === 'multi-account-dedup') {
      const breakdown = await activeDedupBreakdown(existing);
      if (personalized && breakdown.missingName > 0) return { kind: 'error', status: 400, error: missingNameMessage(breakdown.missingName) };
      if (overLimit(breakdown.total)) return { kind: 'quota-exceeded', quota };
      if (!(await claimIntoQueue(id, { totalCount: breakdown.total }))) return { kind: 'error', status: 409, error: ALREADY_SENDING };
      ctx.kickQueue();
      return { kind: 'queued', data: { id, status: 'sending', totalCount: breakdown.total }, message: 'Broadcast queued for immediate background processing' };
    }

    if (existing.segmentConditions) {
      // 管理画面で保存した条件（または前に queue へ入れたときの条件）で送る
      const audience = await countAudience(queuedAudienceParts(existing));
      if (personalized && audience.missingName > 0) return { kind: 'error', status: 400, error: missingNameMessage(audience.missingName) };
      if (overLimit(audience.total)) return { kind: 'quota-exceeded', quota };
      if (!(await claimIntoQueue(id, {}))) return { kind: 'error', status: 409, error: ALREADY_SENDING };
      ctx.kickQueue();
      return { kind: 'queued', data: await serialized(id), message: 'Broadcast queued for immediate background processing' };
    }

    if (personalized) {
      const parts = personalizedAudienceParts(existing);
      if (!parts) return { kind: 'error', status: 400, error: 'targetTagId is required for tag delivery' };
      const audience = await countAudience(parts);
      if (audience.missingName > 0) return { kind: 'error', status: 400, error: missingNameMessage(audience.missingName) };
      if (overLimit(audience.total)) return { kind: 'quota-exceeded', quota };
      const claimed = await claimIntoQueue(id, { totalCount: audience.total, segmentConditions: JSON.stringify(markerConditions(existing)) });
      if (!claimed) return { kind: 'error', status: 409, error: ALREADY_SENDING };
      ctx.kickQueue();
      return { kind: 'queued', data: { id, status: 'sending', totalCount: audience.total }, message: 'Personalized broadcast queued for per-recipient delivery' };
    }

    if (overLimit(await estimateSendAudience(existing))) return { kind: 'quota-exceeded', quota };

    if (existing.targetType === 'tag' && existing.targetTagId) {
      const recipients = await tagRecipients(existing);
      if (recipients.length > 500) {
        if (!(await claimIntoQueue(id, { segmentConditions: JSON.stringify(markerConditions(existing)) }))) {
          return { kind: 'error', status: 409, error: ALREADY_SENDING };
        }
        // cron（最大 5 分）を待たず、すぐに裏で始める
        ctx.kickQueue();
        return { kind: 'queued', data: await serialized(id), message: 'Broadcast queued for batch processing by Cron' };
      }
    }

    const claimedFrom = await claimForSend(id);
    if (!claimedFrom) return { kind: 'error', status: 409, error: ALREADY_SENDING };
    try {
      await processBroadcastSend(sender.client, id, { workerUrl: ctx.workerUrl, sleep: realSleep });
    } catch (error) {
      if (!(error instanceof BroadcastDeliveryError)) {
        await db.update(broadcasts).set({ status: claimedFrom }).where(eq(broadcasts.id, id));
      }
      throw error;
    }
    return { kind: 'sent', data: await serialized(id) };
  } catch (error) {
    if (error instanceof BroadcastDeliveryError) return { kind: 'error', status: 502, error: error.message };
    if (error instanceof BroadcastSenderError || error instanceof BroadcastConfigError) return { kind: 'error', status: 400, error: error.message };
    if (error instanceof LinePlanQuotaError) return { kind: 'error', status: 403, error: 'line_plan_quota_insufficient' };
    throw error;
  }
}

/**
 * `POST /api/broadcasts/:id/send-segment`。条件を保存して queue に入れる。
 * cron を待たずに裏で始める。宛先は追従中に限る（queue の規則）。
 */
export async function sendBroadcastToSegment(id: string, body: Record<string, unknown>, ctx: SendContext): Promise<SendOutcome> {
  const existing = await getBroadcastById(id);
  if (!existing) return { kind: 'error', status: 404, error: 'Broadcast not found' };
  const conditions = body.conditions as SegmentCondition | undefined;
  if (!conditions || !conditions.operator || !Array.isArray(conditions.rules)) {
    return { kind: 'error', status: 400, error: 'conditions with operator and rules array is required' };
  }
  if (!isValidSegmentCondition(conditions)) return { kind: 'error', status: 400, error: INVALID_SEGMENT };
  if (existing.status !== 'draft' && existing.status !== 'scheduled') return { kind: 'error', status: 409, error: ALREADY_SENDING };
  try {
    await resolveSenderForBroadcast(existing);
    const variableError = unsupportedVariablesMessage(existing.messageContent);
    if (variableError) return { kind: 'error', status: 400, error: variableError };
    const quota = await getQuotaUsage();
    if (quota.exceeded) return { kind: 'quota-exceeded', quota };
    const segmentConditions = JSON.stringify(conditions);
    const audience = await countAudience(queuedAudienceParts({ ...existing, segmentConditions }));
    if (quota.monthlyMessages.max > 0 && wouldExceedMonthlyQuota(quota, audience.total)) return { kind: 'quota-exceeded', quota };
    if (hasRecipientVariables(existing.messageContent) && audience.missingName > 0) {
      return { kind: 'error', status: 400, error: missingNameMessage(audience.missingName) };
    }
    if (!(await claimIntoQueue(id, { segmentConditions }))) return { kind: 'error', status: 409, error: ALREADY_SENDING };
    ctx.kickQueue();
    return { kind: 'queued', data: await serialized(id), message: 'Broadcast queued for batch processing by Cron' };
  } catch (error) {
    if (error instanceof BroadcastSenderError) return { kind: 'error', status: 400, error: error.message };
    throw error;
  }
}

// ─── テスト配信 ──────────────────────────────────────────────────────────────

/**
 * `POST /api/broadcasts/:id/test-send`。下書きだけ。アカウントのテスト受信者へ1人ずつ push し、
 * messages_log に delivery_type='test'・broadcast_id=NULL で残す（自前の月間上限には数えない）。
 * 本番の状態と数は変えない。messages_log には送ったアカウントも残す。
 */
export async function testSendBroadcast(id: string, workerUrl: string): Promise<{ sent: number; failed: number }> {
  const broadcast = await getBroadcastById(id);
  if (!broadcast) throw new ApiError(404, 'Broadcast not found');
  if (broadcast.status !== 'draft') throw new ApiError(400, 'Only draft broadcasts can be test-sent');
  if (!broadcast.lineAccountId) throw new ApiError(400, 'Broadcast has no line_account_id');
  const ids = await getTestRecipientIds(broadcast.lineAccountId);
  if (ids.length === 0) throw new ApiError(400, 'No test recipients configured');
  const recipients: Array<typeof friends.$inferSelect> = [];
  for (let i = 0; i < ids.length; i += 90) {
    recipients.push(...(await db.select().from(friends).where(inArray(friends.id, ids.slice(i, i + 90)))));
  }
  const account = await getLineAccount(broadcast.lineAccountId);
  if (!account) throw new ApiError(400, 'LINE account not found');
  const client = new LineClient(account.channelAccessToken);

  let content = broadcast.messageType === 'text' ? `【テスト配信】\n${broadcast.messageContent}` : broadcast.messageContent;
  let type: string = broadcast.messageType;
  if (broadcast.trackLinks !== 0) {
    const tracked = await autoTrackContent(type, content, workerUrl, { lineAccountId: account.id });
    type = tracked.messageType;
    content = tracked.content;
  }

  let sent = 0;
  let failed = 0;
  for (const friend of recipients) {
    try {
      const rendered = renderBroadcastMessageContent(type, content, { liffId: account.liffId, displayName: friend.displayName });
      assertNoUnresolvedBroadcastVariables(rendered);
      await sendAndLog(
        client,
        { type: 'push', to: { friendId: friend.id, lineUserId: friend.lineUserId }, messages: [buildMessage(type, rendered, broadcast.altText || undefined)] },
        { source: 'broadcast', deliveryType: 'test', broadcastId: null, lineAccountId: account.id },
      );
      sent++;
    } catch (error) {
      console.error(`[broadcast] test send to ${friend.id} failed:`, error);
      failed++;
    }
  }
  return { sent, failed };
}

// ─── 見積りと進み具合 ────────────────────────────────────────────────────────

/**
 * `GET /api/broadcasts/:id/preview-count`。送ったら何人に届くか。
 * all はアカウント指定のとき line_account_id が NULL の古い行も数える（送信時の success_count と同じ）。
 * segment と保存した条件は、queue と同じ条件で数える。
 */
export async function previewCount(id: string): Promise<{ count: number; perAccount?: Array<{ accountId: string; sendCount: number }> }> {
  const broadcast = await getBroadcastById(id);
  if (!broadcast) throw new ApiError(404, 'Broadcast not found');
  if (broadcast.targetType === 'multi-account-dedup') {
    const breakdown = await activeDedupBreakdown(broadcast);
    return { count: breakdown.total, perAccount: breakdown.perAccount };
  }
  if (broadcast.segmentConditions) return { count: (await countAudience(queuedAudienceParts(broadcast))).total };
  if (broadcast.targetType === 'tag' && broadcast.targetTagId) {
    return { count: (await countAudience(personalizedAudienceParts(broadcast)!)).total };
  }
  if (broadcast.targetType === 'all') return { count: await countAllTargetFollowers(broadcast.lineAccountId) };
  return { count: 0 };
}

export async function broadcastProgress(id: string) {
  const broadcast = await getBroadcastById(id);
  if (!broadcast) throw new ApiError(404, 'Not found');
  return { status: broadcast.status, totalCount: broadcast.totalCount, successCount: broadcast.successCount, batchOffset: broadcast.batchOffset };
}

/**
 * `POST /api/segments/count`。条件に合う友だちの数。誤りは全部 400。
 * 送信（queuedAudienceParts）と同じく追従中（is_following=1）だけを数える。ブロックした人を数えると、
 * 画面の人数と実際に届く人数が食い違う。accountId があればそのアカウントで絞る
 */
export async function countSegment(body: unknown): Promise<number> {
  let parts: SqlPart[];
  try {
    const { conditions, accountId } = (body ?? {}) as { conditions?: unknown; accountId?: unknown };
    parts = [FOLLOWING];
    const account = accountPart(typeof accountId === 'string' && accountId ? accountId : null, false);
    if (account) parts.push(account);
    parts.push(buildSegmentWhere(conditions as SegmentCondition));
  } catch {
    throw new ApiError(400, INVALID_SEGMENT);
  }
  return (await countAudience(parts)).total;
}

/** `POST /api/broadcasts/dedup-preview`。宛先の一覧は返さない */
export async function dedupPreview(body: Record<string, unknown>) {
  const { accountIds, dedupPriority, targetTagId } = body;
  if (!Array.isArray(accountIds) || !accountIds.every((x) => typeof x === 'string')) throw new ApiError(400, 'accountIds: array of strings required');
  if (!Array.isArray(dedupPriority) || !dedupPriority.every((x) => typeof x === 'string')) {
    throw new ApiError(400, 'dedupPriority: array of strings required');
  }
  if (targetTagId !== undefined && targetTagId !== null && typeof targetTagId !== 'string') throw new ApiError(400, 'targetTagId: string or null');
  const preview = await computeDedupBroadcastPreview(accountIds as string[], dedupPriority as string[], (targetTagId as string | null | undefined) ?? null);
  return {
    totalSelected: preview.totalSelected,
    uniqueRecipients: preview.uniqueRecipients,
    reduction: preview.reduction,
    reductionRate: preview.reductionRate,
    perAccount: preview.perAccount.map(({ recipients: _recipients, ...rest }) => rest),
  };
}
