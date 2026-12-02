import { broadcastInsights, broadcasts } from '@schema';
import { and, db, desc, eq, inArray, sql } from 'void/db';
import { jstNow, toJstString } from '../time';
import { rawSql } from '../mileage/raw';

export type BroadcastRow = typeof broadcasts.$inferSelect;
export type BroadcastInsightRow = typeof broadcastInsights.$inferSelect;
export type BroadcastStatus = BroadcastRow['status'];

export function naiveJst(date: Date): string {
  return toJstString(date).slice(0, 23);
}

export function parseJsonArray(value: unknown): string[] | null {
  if (!value) return null;
  if (Array.isArray(value)) return value as string[];
  if (typeof value !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? (parsed as string[]) : null;
  } catch {
    return null;
  }
}

export function parseJsonObject(value: unknown): Record<string, unknown> | null {
  if (!value) return null;
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function serializeBroadcast(row: BroadcastRow) {
  return {
    id: row.id,
    title: row.title,
    messageType: row.messageType,
    messageContent: row.messageContent,
    targetType: row.targetType,
    targetTagId: row.targetTagId,
    status: row.status,
    scheduledAt: row.scheduledAt,
    sentAt: row.sentAt,
    totalCount: row.totalCount,
    successCount: row.successCount,
    lineRequestId: row.lineRequestId || null,
    aggregationUnit: row.aggregationUnit || null,
    lineAccountId: row.lineAccountId || null,
    segmentConditions: parseJsonObject(row.segmentConditions),
    accountIds: parseJsonArray(row.accountIds),
    dedupPriority: parseJsonArray(row.dedupPriority),
    failedAccountIds: parseJsonArray(row.failedAccountIds),
    trackLinks: row.trackLinks !== 0,
    lastError: row.lastError ?? null,
    createdAt: row.createdAt,
  };
}

export type SerializedBroadcast = ReturnType<typeof serializeBroadcast>;

export async function getBroadcastById(id: string): Promise<BroadcastRow | null> {
  const [row] = await db.select().from(broadcasts).where(eq(broadcasts.id, id)).limit(1);
  return row ?? null;
}

export async function listBroadcasts(lineAccountId?: string): Promise<BroadcastRow[]> {
  const where = lineAccountId
    ? sql`(${broadcasts.lineAccountId} = ${lineAccountId} OR (${broadcasts.targetType} = 'multi-account-dedup'
          AND ${broadcasts.accountIds} IS NOT NULL
          AND EXISTS (SELECT 1 FROM json_each(${broadcasts.accountIds}) WHERE value = ${lineAccountId})))`
    : undefined;
  return db
    .select()
    .from(broadcasts)
    .where(where)
    .orderBy(desc(sql`COALESCE(${broadcasts.sentAt}, ${broadcasts.scheduledAt}, ${broadcasts.createdAt})`));
}

export interface CreateBroadcastValues {
  id?: string;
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
  segmentConditions?: string | null;
}

export async function insertBroadcast(values: CreateBroadcastValues): Promise<BroadcastRow> {
  const [row] = await db
    .insert(broadcasts)
    .values({
      id: values.id ?? crypto.randomUUID(),
      title: values.title,
      messageType: values.messageType,
      messageContent: values.messageContent,
      targetType: values.targetType,
      targetTagId: values.targetTagId,
      status: values.scheduledAt ? 'scheduled' : 'draft',
      scheduledAt: values.scheduledAt,
      totalCount: 0,
      successCount: 0,
      accountIds: values.accountIds ? JSON.stringify(values.accountIds) : null,
      dedupPriority: values.dedupPriority ? JSON.stringify(values.dedupPriority) : null,
      trackLinks: values.trackLinks === false ? 0 : 1,
      lineAccountId: values.lineAccountId,
      altText: values.altText,
      segmentConditions: values.segmentConditions ?? null,
      createdAt: jstNow(),
    })
    .returning();
  return row!;
}

export async function deleteBroadcastRow(id: string): Promise<void> {
  await db.delete(broadcasts).where(eq(broadcasts.id, id));
}

export function changes(result: unknown): number {
  return (result as { meta?: { changes?: number } } | undefined)?.meta?.changes ?? 0;
}

export interface StatusUpdate {
  lastError?: string | null;
  totalCount?: number;
  successCount?: number;
  now?: Date;
}

export async function updateBroadcastStatus(id: string, status: BroadcastStatus, update: StatusUpdate = {}): Promise<void> {
  const set: Partial<typeof broadcasts.$inferInsert> = { status };
  if (status === 'sent') {
    set.sentAt = update.now ? toJstString(update.now) : jstNow();
    set.dedupProgress = null;
    set.batchLockAt = null;
  }
  if ((status === 'sent' || status === 'sending') && update.lastError === undefined) set.lastError = null;
  if (update.lastError !== undefined) set.lastError = update.lastError;
  if (update.totalCount !== undefined) set.totalCount = update.totalCount;
  if (update.successCount !== undefined) set.successCount = update.successCount;
  await db.update(broadcasts).set(set).where(eq(broadcasts.id, id));
}

export async function setBroadcastLastError(id: string, error: string | null): Promise<void> {
  await db.update(broadcasts).set({ lastError: error }).where(eq(broadcasts.id, id));
}

export async function setBroadcastLineRequest(id: string, lineRequestId: string | null, aggregationUnit: string | null): Promise<void> {
  await db.update(broadcasts).set({ lineRequestId, aggregationUnit }).where(eq(broadcasts.id, id));
}

export async function saveBatchProgress(id: string, batchOffset: number, additionalSuccess = 0): Promise<void> {
  await db
    .update(broadcasts)
    .set({ batchOffset, successCount: sql`${broadcasts.successCount} + ${additionalSuccess}` })
    .where(eq(broadcasts.id, id));
}

export async function createBroadcastInsight(broadcastId: string): Promise<void> {
  const [existing] = await db
    .select({ id: broadcastInsights.id })
    .from(broadcastInsights)
    .where(eq(broadcastInsights.broadcastId, broadcastId))
    .limit(1);
  if (existing) return;
  await db.insert(broadcastInsights).values({ id: crypto.randomUUID(), broadcastId, status: 'pending', createdAt: jstNow() });
}

export async function latestInsight(broadcastId: string): Promise<BroadcastInsightRow | null> {
  const [row] = await db
    .select()
    .from(broadcastInsights)
    .where(eq(broadcastInsights.broadcastId, broadcastId))
    .orderBy(desc(broadcastInsights.createdAt))
    .limit(1);
  return row ?? null;
}

export async function listQueuedBroadcasts(): Promise<BroadcastRow[]> {
  return db
    .select()
    .from(broadcasts)
    .where(
      and(
        eq(broadcasts.status, 'sending'),
        sql`${broadcasts.batchOffset} >= 0`,
        sql`${broadcasts.sentAt} IS NULL`,
        sql`(${broadcasts.segmentConditions} IS NOT NULL OR ${broadcasts.accountIds} IS NOT NULL)`,
      ),
    )
    .orderBy(broadcasts.createdAt);
}

export async function claimQueuedBroadcast(id: string, expectedOffset: number, now: Date): Promise<boolean> {
  const result = await db
    .update(broadcasts)
    .set({ batchOffset: -1, batchLockAt: naiveJst(now) })
    .where(and(eq(broadcasts.id, id), eq(broadcasts.batchOffset, expectedOffset)))
    .run();
  return changes(result) > 0;
}

export async function claimForSend(id: string): Promise<'draft' | 'scheduled' | null> {
  for (const from of ['draft', 'scheduled'] as const) {
    const result = await db
      .update(broadcasts)
      .set({ status: 'sending' })
      .where(and(eq(broadcasts.id, id), eq(broadcasts.status, from)))
      .run();
    if (changes(result) > 0) return from;
  }
  return null;
}

export async function claimIntoQueue(
  id: string,
  values: { totalCount?: number; segmentConditions?: string | null },
): Promise<boolean> {
  const set: Partial<typeof broadcasts.$inferInsert> = { status: 'sending', batchOffset: 0 };
  if (values.totalCount !== undefined) set.totalCount = values.totalCount;
  if (values.segmentConditions !== undefined) set.segmentConditions = values.segmentConditions;
  const result = await db
    .update(broadcasts)
    .set(set)
    .where(and(eq(broadcasts.id, id), inArray(broadcasts.status, ['draft', 'scheduled'])))
    .run();
  return changes(result) > 0;
}

export async function recordSenderFailure(id: string, message: string): Promise<void> {
  try {
    await db
      .update(broadcasts)
      .set({ lastError: message })
      .where(and(eq(broadcasts.id, id), inArray(broadcasts.status, ['draft', 'scheduled', 'sending'])));
  } catch {
  }
}

export async function recoverStalledBroadcastRows(now: Date): Promise<number> {
  const current = naiveJst(now);
  const base = `UPDATE broadcasts SET batch_offset = 0, batch_lock_at = NULL
     WHERE status = 'sending' AND batch_offset = -1 AND sent_at IS NULL AND batch_lock_at IS NOT NULL`;
  const statements = [
    rawSql(
      `${base} AND success_count = 0 AND (segment_conditions IS NOT NULL OR account_ids IS NOT NULL)
         AND julianday(?) - julianday(batch_lock_at) > 0.021`,
      [current],
    ),
    rawSql(
      `${base} AND target_type = 'multi-account-dedup' AND success_count > 0 AND dedup_progress IS NOT NULL
         AND julianday(?) - julianday(batch_lock_at) > 0.0021`,
      [current],
    ),
    rawSql(
      `${base} AND target_type != 'multi-account-dedup' AND segment_conditions IS NOT NULL
         AND instr(replace(message_content, ' ', ''), '{{name}}') > 0
         AND julianday(?) - julianday(batch_lock_at) > 0.0021`,
      [current],
    ),
  ];
  let recovered = 0;
  for (const statement of statements) recovered += changes(await db.run(statement));
  return recovered;
}
