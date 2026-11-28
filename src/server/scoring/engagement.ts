// 外部からの行動イベントの受け口（`POST /api/mileage/events` と
// `POST /api/integrations/ig-harness/engagement`）。行動を1回だけ残してキューに積むだけで、マイルの計算は cron が行う。
// 入力の検査の順と文（snake_case のコードを含む）は line-harness-oss と同じ（既存の呼び出し元が読む）。
import { enqueueEngagementEvent } from '../mileage/events';

export type IngestResult =
  | { ok: true; eventId: string }
  | { ok: false; status: 400 | 404 | 413 | 422 | 500; error: string };

const METADATA_MAX = 4096;

function str(value: unknown, trim = true): string {
  if (typeof value !== 'string') return '';
  return trim ? value.trim() : value;
}

function objectOrEmpty(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function isFriendNotFound(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith('Mileage friend not found:');
}

/** `POST /api/mileage/events`。本文は JSON を読んだもの */
export async function ingestMileageEvent(body: Record<string, unknown>): Promise<IngestResult> {
  const friendId = str(body.friendId);
  const eventType = str(body.eventType);
  const source = str(body.source);
  const sourceEventId = str(body.sourceEventId);
  if (!friendId || !eventType || !source || !sourceEventId) {
    return { ok: false, status: 400, error: 'friendId, eventType, source and sourceEventId are required' };
  }
  if (friendId.length > 128 || eventType.length > 100 || source.length > 100 || sourceEventId.length > 256) {
    return { ok: false, status: 400, error: 'one or more fields are too long' };
  }
  const metadata = objectOrEmpty(body.metadata);
  if (JSON.stringify(metadata).length > METADATA_MAX) return { ok: false, status: 413, error: 'metadata_too_large' };
  try {
    const event = await enqueueEngagementEvent({
      friendId,
      eventType,
      source,
      sourceEventId,
      subjectKey: typeof body.subjectKey === 'string' ? body.subjectKey.slice(0, 256) : null,
      metadata,
      occurredAt: typeof body.occurredAt === 'string' ? body.occurredAt : undefined,
    });
    return { ok: true, eventId: event.id };
  } catch (error) {
    if (isFriendNotFound(error)) return { ok: false, status: 404, error: 'friend_not_found' };
    throw error;
  }
}

export const INSTAGRAM_EVENT_TYPES: ReadonlySet<string> = new Set([
  'instagram_dm_received',
  'instagram_comment_created',
  'instagram_story_mentioned',
]);

/** `POST /api/integrations/ig-harness/engagement`。source は `instagram` に固定 */
export async function ingestInstagramEngagement(body: Record<string, unknown>): Promise<IngestResult> {
  const friendId = str(body.friendId);
  const eventType = str(body.eventType, false);
  const sourceEventId = str(body.sourceEventId);
  if (!friendId || friendId.length > 128 || !sourceEventId || sourceEventId.length > 256) {
    return { ok: false, status: 422, error: 'invalid_identity' };
  }
  if (!INSTAGRAM_EVENT_TYPES.has(eventType)) return { ok: false, status: 422, error: 'invalid_event_type' };
  const metadata = objectOrEmpty(body.metadata);
  if (JSON.stringify(metadata).length > METADATA_MAX) return { ok: false, status: 413, error: 'metadata_too_large' };
  try {
    const event = await enqueueEngagementEvent({
      friendId,
      eventType,
      source: 'instagram',
      sourceEventId,
      subjectKey: typeof body.subjectKey === 'string' ? body.subjectKey.slice(0, 256) : null,
      metadata,
    });
    return { ok: true, eventId: event.id };
  } catch (error) {
    if (isFriendNotFound(error)) return { ok: false, status: 404, error: 'friend_not_found' };
    console.error('IG Harness engagement mileage failed:', error);
    return { ok: false, status: 500, error: 'internal_error' };
  }
}

/** 本文を JSON として読む。読めないか object でなければ null */
export async function readJsonObject(req: { json(): Promise<unknown> }): Promise<Record<string, unknown> | null> {
  try {
    const body = await req.json();
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  } catch {
    return null;
  }
}
