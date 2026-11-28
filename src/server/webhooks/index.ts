// 受信と送信の Webhook。
//
// - 受信の署名にタイムスタンプを含める。`X-Webhook-Timestamp`（UNIX 秒）と
//   `X-Webhook-Signature` = HMAC-SHA256(secret, `<timestamp>.<生の本文>`) の16進。前後5分を過ぎたら拒む
// - 既存の送り手は本文だけに署名している。`X-Webhook-Timestamp` が無い要求は古い形（HMAC(secret, 生の本文)）として
//   受けるが、同じ署名を 24 時間覚え（incoming_webhook_replays）、その間の再送は処理しない。受けるたびに警告を残す
// - 送信の本文から `replyToken` を外す（LINE の返信用トークンを外部へ渡さない）
import { incomingWebhookReplays, incomingWebhooks, outgoingWebhooks } from '@schema';
import { db, desc, eq, lt, sql } from 'void/db';
import { ApiError } from '../http';
import { jstNow, toJstString } from '../time';

export const MIN_SECRET_LENGTH = 32;
/** 受信の署名のタイムスタンプの許容幅（秒） */
export const SIGNATURE_TOLERANCE_SECONDS = 300;
/** 古い形（本文だけの署名）の要求を、同じ署名の再送として弾く時間（秒） */
export const LEGACY_REPLAY_WINDOW_SECONDS = 24 * 60 * 60;
export const WEBHOOK_TIMESTAMP_HEADER = 'X-Webhook-Timestamp';
export const WEBHOOK_SIGNATURE_HEADER = 'X-Webhook-Signature';

export type IncomingWebhookRow = typeof incomingWebhooks.$inferSelect;
export type OutgoingWebhookRow = typeof outgoingWebhooks.$inferSelect;

// ─── 署名 ───────────────────────────────────────────────────────────────────

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(message)));
  return Array.from(mac, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** 長さが違えば false。同じ長さなら時間一定で比べる */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ─── 入力の検査 ─────────────────────────────────────────────

function secretError(secret: unknown): string | null {
  return typeof secret !== 'string' || secret.length < MIN_SECRET_LENGTH
    ? `secret must be at least ${MIN_SECRET_LENGTH} characters`
    : null;
}

function httpsUrlError(url: unknown): string | null {
  if (typeof url !== 'string' || url.length === 0) return 'url is required';
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'url must be a valid absolute URL';
  }
  return parsed.protocol === 'https:' ? null : 'url must use https:// scheme';
}

function hasValidSecret(secret: string | null): boolean {
  return !!secret && secret.length >= MIN_SECRET_LENGTH;
}

function asRecord(body: unknown): Record<string, unknown> {
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function parseEventTypes(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function assertActivationAllowed(isActive: unknown, effectiveSecret: string | null): void {
  if (isActive !== true) return;
  if (!hasValidSecret(effectiveSecret)) {
    throw new ApiError(
      400,
      `Cannot activate webhook: secret must be at least ${MIN_SECRET_LENGTH} characters. Update the secret first.`,
    );
  }
}

function assertIsActiveType(isActive: unknown): void {
  if (isActive !== undefined && typeof isActive !== 'boolean') throw new ApiError(400, 'isActive must be a boolean');
}

// ─── 受信 Webhook ─────────────────────────────────────────────────────────────

export function serializeIncoming(row: IncomingWebhookRow) {
  return {
    id: row.id,
    name: row.name,
    sourceType: row.sourceType,
    hasSecret: hasValidSecret(row.secret),
    isActive: Boolean(row.isActive),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function getIncomingWebhook(id: string): Promise<IncomingWebhookRow | null> {
  const [row] = await db.select().from(incomingWebhooks).where(eq(incomingWebhooks.id, id)).limit(1);
  return row ?? null;
}

export async function listIncomingWebhooks() {
  const rows = await db.select().from(incomingWebhooks).orderBy(desc(incomingWebhooks.createdAt));
  return rows.map(serializeIncoming);
}

/** 作る。secret はこの応答でだけ返す */
export async function createIncomingWebhook(input: unknown) {
  const body = asRecord(input);
  if (!body.name || typeof body.name !== 'string') throw new ApiError(400, 'name is required');
  const error = secretError(body.secret);
  if (error) throw new ApiError(400, error);
  const now = jstNow();
  const [row] = await db
    .insert(incomingWebhooks)
    .values({
      id: crypto.randomUUID(),
      name: body.name,
      sourceType: optionalString(body.sourceType) || 'custom',
      secret: body.secret as string,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return {
    id: row!.id,
    name: row!.name,
    sourceType: row!.sourceType,
    secret: row!.secret,
    isActive: Boolean(row!.isActive),
    createdAt: row!.createdAt,
  };
}

export async function updateIncomingWebhook(id: string, input: unknown) {
  const body = asRecord(input);
  assertIsActiveType(body.isActive);
  if (body.secret !== undefined) {
    const error = secretError(body.secret);
    if (error) throw new ApiError(400, error);
  }
  const existing = await getIncomingWebhook(id);
  if (!existing) throw new ApiError(404, 'Not found');
  assertActivationAllowed(body.isActive, optionalString(body.secret) ?? existing.secret);

  const set: Partial<typeof incomingWebhooks.$inferInsert> = {};
  if (typeof body.name === 'string') set.name = body.name;
  if (typeof body.sourceType === 'string') set.sourceType = body.sourceType;
  if (typeof body.secret === 'string') set.secret = body.secret;
  if (typeof body.isActive === 'boolean') set.isActive = body.isActive ? 1 : 0;
  if (Object.keys(set).length > 0) {
    await db.update(incomingWebhooks).set({ ...set, updatedAt: jstNow() }).where(eq(incomingWebhooks.id, id));
  }
  const updated = await getIncomingWebhook(id);
  if (!updated) throw new ApiError(404, 'Not found');
  const { createdAt: _c, updatedAt: _u, ...rest } = serializeIncoming(updated);
  return rest;
}

/** 無い id でも成功 */
export async function deleteIncomingWebhook(id: string): Promise<void> {
  await db.delete(incomingWebhooks).where(eq(incomingWebhooks.id, id));
}

export interface IncomingVerification {
  webhook: IncomingWebhookRow;
  payload: unknown;
  /** 署名の形。legacy は本文だけの署名（タイムスタンプなし） */
  scheme: 'timestamped' | 'legacy';
  /** 古い形で、24 時間のうちに同じ署名を受けていた。処理しない */
  duplicate: boolean;
}

/**
 * 受信口の検査。順は 存在と有効 → secret → ヘッダ → 署名 → JSON。
 * `X-Webhook-Timestamp` があれば `<timestamp>.<本文>` の署名と前後5分の窓を確かめる。
 * 無ければ古い形（本文だけの署名）として確かめ、同じ署名を 24 時間のうちに受けていれば duplicate にする。
 */
export async function verifyIncomingDelivery(input: {
  id: string;
  rawBody: string;
  signature: string | undefined;
  timestamp: string | undefined;
  nowSeconds?: number;
}): Promise<IncomingVerification> {
  const webhook = await getIncomingWebhook(input.id);
  if (!webhook || !webhook.isActive) throw new ApiError(404, 'Webhook not found or inactive');
  if (!hasValidSecret(webhook.secret)) throw new ApiError(503, 'Webhook is not configured for secure delivery');
  if (!input.signature) throw new ApiError(401, `${WEBHOOK_SIGNATURE_HEADER} header is required`);
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const signature = input.signature.trim().toLowerCase();
  const scheme = input.timestamp === undefined ? 'legacy' : 'timestamped';

  if (scheme === 'timestamped') {
    const ts = /^\d{1,12}$/.test(input.timestamp!) ? Number(input.timestamp) : Number.NaN;
    if (!Number.isFinite(ts) || Math.abs(now - ts) > SIGNATURE_TOLERANCE_SECONDS) {
      throw new ApiError(401, 'Webhook timestamp is outside the allowed window');
    }
    const expected = await hmacSha256Hex(webhook.secret!, `${input.timestamp}.${input.rawBody}`);
    if (!safeEqual(signature, expected)) throw new ApiError(401, 'Invalid signature');
  } else {
    const expected = await hmacSha256Hex(webhook.secret!, input.rawBody);
    if (!safeEqual(signature, expected)) throw new ApiError(401, 'Invalid signature');
  }

  let payload: unknown;
  try {
    payload = JSON.parse(input.rawBody);
  } catch {
    throw new ApiError(400, 'Invalid JSON body');
  }
  if (scheme === 'timestamped') return { webhook, payload, scheme, duplicate: false };

  console.warn(
    `[incoming-webhook] ${webhook.id}: accepted a legacy body-only signature. Ask the sender to sign "<timestamp>.<body>" with ${WEBHOOK_TIMESTAMP_HEADER}`,
  );
  const duplicate = !(await claimLegacySignature(webhook.id, signature, new Date(now * 1000)));
  if (duplicate) console.warn(`[incoming-webhook] ${webhook.id}: ignored a replayed legacy delivery`);
  return { webhook, payload, scheme, duplicate };
}

/**
 * 古い形の署名を覚える。初めて（か、前に受けてから 24 時間を過ぎた）なら true。
 * 署名は secret と本文で決まるので、同じ署名は同じ本文の再送になる。
 */
async function claimLegacySignature(webhookId: string, signature: string, now: Date): Promise<boolean> {
  const receivedAt = toJstString(now);
  const windowStart = toJstString(new Date(now.getTime() - LEGACY_REPLAY_WINDOW_SECONDS * 1000));
  const result = await db
    .insert(incomingWebhookReplays)
    .values({ signature, incomingWebhookId: webhookId, receivedAt })
    .onConflictDoUpdate({
      target: incomingWebhookReplays.signature,
      set: { incomingWebhookId: webhookId, receivedAt },
      setWhere: sql`${incomingWebhookReplays.receivedAt} < ${windowStart}`,
    })
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

/** 24 時間を過ぎた古い形の署名を消す（6 時間ごとの cron）。消した行の数を返す */
export async function pruneIncomingWebhookReplays(now: Date = new Date()): Promise<number> {
  const cutoff = toJstString(new Date(now.getTime() - LEGACY_REPLAY_WINDOW_SECONDS * 1000));
  const result = await db.delete(incomingWebhookReplays).where(lt(incomingWebhookReplays.receivedAt, cutoff)).run();
  return result.meta?.changes ?? 0;
}

// ─── 送信 Webhook ─────────────────────────────────────────────────────────────

export function serializeOutgoing(row: OutgoingWebhookRow) {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    eventTypes: parseEventTypes(row.eventTypes),
    hasSecret: hasValidSecret(row.secret),
    isActive: Boolean(row.isActive),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function getOutgoingWebhook(id: string): Promise<OutgoingWebhookRow | null> {
  const [row] = await db.select().from(outgoingWebhooks).where(eq(outgoingWebhooks.id, id)).limit(1);
  return row ?? null;
}

export async function listOutgoingWebhooks() {
  const rows = await db.select().from(outgoingWebhooks).orderBy(desc(outgoingWebhooks.createdAt));
  return rows.map(serializeOutgoing);
}

function eventTypesInput(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) throw new ApiError(400, 'eventTypes must be an array of strings');
  return value as string[];
}

export async function createOutgoingWebhook(input: unknown) {
  const body = asRecord(input);
  if (!body.name || typeof body.name !== 'string') throw new ApiError(400, 'name is required');
  const urlError = httpsUrlError(body.url);
  if (urlError) throw new ApiError(400, urlError);
  const error = secretError(body.secret);
  if (error) throw new ApiError(400, error);
  const eventTypes = eventTypesInput(body.eventTypes) ?? [];
  const now = jstNow();
  const [row] = await db
    .insert(outgoingWebhooks)
    .values({
      id: crypto.randomUUID(),
      name: body.name,
      url: body.url as string,
      eventTypes: JSON.stringify(eventTypes),
      secret: body.secret as string,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return {
    id: row!.id,
    name: row!.name,
    url: row!.url,
    eventTypes: parseEventTypes(row!.eventTypes),
    secret: row!.secret,
    isActive: Boolean(row!.isActive),
    createdAt: row!.createdAt,
  };
}

export async function updateOutgoingWebhook(id: string, input: unknown) {
  const body = asRecord(input);
  assertIsActiveType(body.isActive);
  if (body.url !== undefined) {
    const urlError = httpsUrlError(body.url);
    if (urlError) throw new ApiError(400, urlError);
  }
  if (body.secret !== undefined) {
    const error = secretError(body.secret);
    if (error) throw new ApiError(400, error);
  }
  const eventTypes = eventTypesInput(body.eventTypes);
  const existing = await getOutgoingWebhook(id);
  if (!existing) throw new ApiError(404, 'Not found');
  assertActivationAllowed(body.isActive, optionalString(body.secret) ?? existing.secret);
  if (body.isActive === true) {
    const urlError = httpsUrlError(optionalString(body.url) ?? existing.url);
    if (urlError) throw new ApiError(400, `Cannot activate webhook: ${urlError}`);
  }

  const set: Partial<typeof outgoingWebhooks.$inferInsert> = {};
  if (typeof body.name === 'string') set.name = body.name;
  if (typeof body.url === 'string') set.url = body.url;
  if (eventTypes) set.eventTypes = JSON.stringify(eventTypes);
  if (typeof body.secret === 'string') set.secret = body.secret;
  if (typeof body.isActive === 'boolean') set.isActive = body.isActive ? 1 : 0;
  if (Object.keys(set).length > 0) {
    await db.update(outgoingWebhooks).set({ ...set, updatedAt: jstNow() }).where(eq(outgoingWebhooks.id, id));
  }
  const updated = await getOutgoingWebhook(id);
  if (!updated) throw new ApiError(404, 'Not found');
  const { createdAt: _c, updatedAt: _u, ...rest } = serializeOutgoing(updated);
  return rest;
}

export async function deleteOutgoingWebhook(id: string): Promise<void> {
  await db.delete(outgoingWebhooks).where(eq(outgoingWebhooks.id, id));
}

/** event_types に種類そのものか `*` を持つ、有効な送信 Webhook */
export async function activeOutgoingWebhooksFor(eventType: string): Promise<OutgoingWebhookRow[]> {
  const rows = await db.select().from(outgoingWebhooks).where(eq(outgoingWebhooks.isActive, 1));
  return rows.filter((row) => {
    const types = parseEventTypes(row.eventTypes);
    return types.includes(eventType) || types.includes('*');
  });
}

/** 外部へ出さない項目。LINE の返信用トークンは1回きりの秘密 */
const PRIVATE_KEYS = new Set(['replyToken']);

function withoutPrivateKeys(data: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(data).filter(([key]) => !PRIVATE_KEYS.has(key)));
}

export interface OutgoingPayload {
  friendId?: string | null;
  eventData?: Record<string, unknown>;
  [key: string]: unknown;
}

/**
 * 購読している送信 Webhook へ POST する。本文は `{event, timestamp(JST), data}`、
 * secret があれば本文の HMAC-SHA256 の16進を `X-Webhook-Signature` に付ける。
 * 失敗は記録して握りつぶし、再送しない。2xx で受けた数を返す。
 */
export async function fireOutgoingWebhooks(eventType: string, payload: OutgoingPayload): Promise<number> {
  let delivered = 0;
  let subscribers: OutgoingWebhookRow[];
  try {
    subscribers = await activeOutgoingWebhooksFor(eventType);
  } catch (error) {
    console.error('fireOutgoingWebhooks error:', error);
    return 0;
  }
  if (subscribers.length === 0) return 0;

  const data = withoutPrivateKeys(payload);
  if (payload.eventData) data.eventData = withoutPrivateKeys(payload.eventData);
  const body = JSON.stringify({ event: eventType, timestamp: jstNow(), data });

  for (const webhook of subscribers) {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (webhook.secret) headers[WEBHOOK_SIGNATURE_HEADER] = await hmacSha256Hex(webhook.secret, body);
      const res = await fetch(webhook.url, { method: 'POST', headers, body });
      await res.body?.cancel();
      if (res.ok) delivered += 1;
      else console.error(`送信Webhook ${webhook.id} への通知失敗: HTTP ${res.status}`);
    } catch (error) {
      console.error(`送信Webhook ${webhook.id} への通知失敗:`, error);
    }
  }
  return delivered;
}

/** 本文を JSON として読む。読めなければ 400 `Invalid JSON body` */
export async function readJsonBody(req: { json(): Promise<unknown> }): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new ApiError(400, 'Invalid JSON body');
  }
}
