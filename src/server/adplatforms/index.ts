// 広告プラットフォームと CV 送信。
//
// - POST・PUT・GET のどの応答でも config を伏せる
// - `/api/ad-platforms/test` は指定したプラットフォームにだけ送る
// - Meta の fbc の時刻はクリック（ref_tracking の行）の時刻にする。event_id を付ける
// - Google の conversion_date_time は JST の `yyyy-mm-dd hh:mm:ss+09:00`（UTC の Z を置き換えるだけだと9時間ずれる）
// - X は OAuth 1.0a の署名が要るので送らず、failed として記録する
import { adConversionLogs, adPlatforms, refTracking } from '@schema';
import { and, db, desc, eq, isNotNull, or } from 'void/db';
import { ApiError } from '../http';
import { jstNow } from '../time';

export const AD_PLATFORM_NAMES = ['meta', 'x', 'google', 'tiktok'] as const;
export type AdPlatformName = (typeof AD_PLATFORM_NAMES)[number];
export type AdPlatformRow = typeof adPlatforms.$inferSelect;
type RefTrackingRow = typeof refTracking.$inferSelect;

export const AD_LOGS_DEFAULT_LIMIT = 50;
export const AD_LOGS_MAX_LIMIT = 500;

export const X_NOT_SUPPORTED_MESSAGE = 'X conversions require OAuth 1.0a request signing, which is not configured';

interface AdPlatformConfig {
  pixel_id?: string;
  access_token?: string;
  test_event_code?: string;
  customer_id?: string;
  conversion_action_id?: string;
  oauth_token?: string;
  developer_token?: string;
  pixel_code?: string;
  [key: string]: unknown;
}

function parseConfig(raw: string): AdPlatformConfig {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as AdPlatformConfig) : {};
  } catch {
    return {};
  }
}

/** 9 文字以上の文字列は先頭4と末尾4だけ残す */
export function maskConfig(config: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(config).map(([key, value]) =>
      typeof value === 'string' && value.length > 8 ? [key, `${value.slice(0, 4)}****${value.slice(-4)}`] : [key, value],
    ),
  );
}

export function serializeAdPlatform(row: AdPlatformRow) {
  return {
    id: row.id,
    name: row.name,
    displayName: row.displayName,
    config: maskConfig(parseConfig(row.config)),
    isActive: !!row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function asRecord(body: unknown): Record<string, unknown> {
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

function isConfigObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export async function listAdPlatforms() {
  const rows = await db.select().from(adPlatforms).orderBy(desc(adPlatforms.createdAt));
  return rows.map(serializeAdPlatform);
}

export async function getAdPlatform(id: string): Promise<AdPlatformRow | null> {
  const [row] = await db.select().from(adPlatforms).where(eq(adPlatforms.id, id)).limit(1);
  return row ?? null;
}

/** 有効な、その名前の最初の1行（name に UNIQUE は無い） */
export async function getActiveAdPlatformByName(name: string): Promise<AdPlatformRow | null> {
  const [row] = await db
    .select()
    .from(adPlatforms)
    .where(and(eq(adPlatforms.name, name), eq(adPlatforms.isActive, 1)))
    .limit(1);
  return row ?? null;
}

export async function createAdPlatform(input: unknown) {
  const body = asRecord(input);
  if (!body.name || !body.config) throw new ApiError(400, 'name and config are required');
  if (typeof body.name !== 'string' || !(AD_PLATFORM_NAMES as readonly string[]).includes(body.name)) {
    throw new ApiError(400, `name must be one of: ${AD_PLATFORM_NAMES.join(', ')}`);
  }
  if (!isConfigObject(body.config)) throw new ApiError(400, 'config must be an object');
  const now = jstNow();
  const [row] = await db
    .insert(adPlatforms)
    .values({
      id: crypto.randomUUID(),
      name: body.name,
      displayName: typeof body.displayName === 'string' ? body.displayName : null,
      config: JSON.stringify(body.config),
      isActive: 1,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return serializeAdPlatform(row!);
}

/** PUT は name の許可リストを見ない。config は丸ごと置き換える */
export async function updateAdPlatform(id: string, input: unknown) {
  const body = asRecord(input);
  if (body.config !== undefined && !isConfigObject(body.config)) throw new ApiError(400, 'config must be an object');
  if (body.isActive !== undefined && typeof body.isActive !== 'boolean') throw new ApiError(400, 'isActive must be a boolean');
  const set: Partial<typeof adPlatforms.$inferInsert> = { updatedAt: jstNow() };
  if (typeof body.name === 'string') set.name = body.name;
  if (body.displayName === null || typeof body.displayName === 'string') set.displayName = body.displayName;
  if (isConfigObject(body.config)) set.config = JSON.stringify(body.config);
  if (typeof body.isActive === 'boolean') set.isActive = body.isActive ? 1 : 0;
  await db.update(adPlatforms).set(set).where(eq(adPlatforms.id, id));
  const row = await getAdPlatform(id);
  if (!row) throw new ApiError(404, 'Not found');
  return serializeAdPlatform(row);
}

export async function deleteAdPlatform(id: string): Promise<void> {
  await db.delete(adPlatforms).where(eq(adPlatforms.id, id));
}

export async function listAdConversionLogs(platformId: string, limit: number) {
  const rows = await db
    .select()
    .from(adConversionLogs)
    .where(eq(adConversionLogs.adPlatformId, platformId))
    .orderBy(desc(adConversionLogs.createdAt))
    .limit(limit);
  return rows.map((l) => ({
    id: l.id,
    adPlatformId: l.adPlatformId,
    friendId: l.friendId,
    eventName: l.eventName,
    clickId: l.clickId,
    clickIdType: l.clickIdType,
    status: l.status,
    errorMessage: l.errorMessage,
    createdAt: l.createdAt,
  }));
}

/** `POST /api/ad-platforms/test`。friendId があれば、指定したプラットフォームにだけ実際に送る */
export async function testAdPlatform(input: unknown): Promise<{ message: string }> {
  const body = asRecord(input);
  if (!body.platform || !body.eventName || typeof body.platform !== 'string' || typeof body.eventName !== 'string') {
    throw new ApiError(400, 'platform and eventName are required');
  }
  const platform = await getActiveAdPlatformByName(body.platform);
  if (!platform) throw new ApiError(404, `Platform "${body.platform}" not found or inactive`);
  if (typeof body.friendId === 'string' && body.friendId) {
    await sendAdConversions(body.friendId, body.eventName, undefined, { platformIds: [platform.id] });
    return { message: 'Test conversion sent via full pipeline' };
  }
  return { message: `Platform "${body.platform}" is configured and active. Provide friendId to send a test conversion.` };
}

// ─── CV 送信 ─────────────────────────────────────────────────────────────────

export interface SendAdConversionOptions {
  /** 送るプラットフォームを絞る（ad_platforms.id）。省略すると有効な全部 */
  platformIds?: string[];
  /** 媒体側の重複排除に使う ID。省略すると送るたびに作る */
  eventId?: string;
  now?: Date;
}

export interface AdConversionResult {
  platformId: string;
  status: 'sent' | 'failed';
}

const CLICK_ID_OF: Record<AdPlatformName, 'fbclid' | 'twclid' | 'gclid' | 'ttclid'> = {
  meta: 'fbclid',
  x: 'twclid',
  google: 'gclid',
  tiktok: 'ttclid',
};

async function latestClickRef(friendId: string): Promise<RefTrackingRow | null> {
  const [row] = await db
    .select()
    .from(refTracking)
    .where(
      and(
        eq(refTracking.friendId, friendId),
        or(isNotNull(refTracking.fbclid), isNotNull(refTracking.gclid), isNotNull(refTracking.twclid), isNotNull(refTracking.ttclid)),
      ),
    )
    .orderBy(desc(refTracking.createdAt))
    .limit(1);
  return row ?? null;
}

/**
 * 友だちの最新のクリック ID 付き ref_tracking を1件取り、有効な媒体ごとに、対応するクリック ID があれば送る。
 * 結果は ad_conversion_logs に `sent` / `failed` で残す。例外は投げない。
 */
export async function sendAdConversions(
  friendId: string,
  eventName: string,
  value?: number,
  options: SendAdConversionOptions = {},
): Promise<AdConversionResult[]> {
  const ref = await latestClickRef(friendId);
  if (!ref) return [];
  let platforms = await db.select().from(adPlatforms).where(eq(adPlatforms.isActive, 1));
  if (options.platformIds) platforms = platforms.filter((p) => options.platformIds!.includes(p.id));
  const now = options.now ?? new Date();
  const results: AdConversionResult[] = [];

  for (const platform of platforms) {
    if (!(AD_PLATFORM_NAMES as readonly string[]).includes(platform.name)) continue;
    const name = platform.name as AdPlatformName;
    const clickIdType = CLICK_ID_OF[name];
    const clickId = ref[clickIdType];
    if (!clickId) continue;
    const config = parseConfig(platform.config);
    const eventId = options.eventId ?? crypto.randomUUID();
    try {
      await SENDERS[name]({ config, ref, clickId, eventName, value, eventId, now });
      await logConversion({ platformId: platform.id, friendId, eventName, clickId, clickIdType, status: 'sent' });
      results.push({ platformId: platform.id, status: 'sent' });
    } catch (error) {
      await logConversion({
        platformId: platform.id,
        friendId,
        eventName,
        clickId,
        clickIdType,
        status: 'failed',
        errorMessage: error instanceof Error ? error.message : String(error),
      }).catch((logError: unknown) => console.error('ad_conversion_logs write failed', logError));
      results.push({ platformId: platform.id, status: 'failed' });
    }
  }
  return results;
}

async function logConversion(input: {
  platformId: string;
  friendId: string;
  eventName: string;
  clickId: string;
  clickIdType: string;
  status: 'sent' | 'failed';
  errorMessage?: string;
}): Promise<void> {
  await db.insert(adConversionLogs).values({
    id: crypto.randomUUID(),
    adPlatformId: input.platformId,
    friendId: input.friendId,
    eventName: input.eventName,
    clickId: input.clickId,
    clickIdType: input.clickIdType,
    status: input.status,
    errorMessage: input.errorMessage ?? null,
    createdAt: jstNow(),
  });
}

interface SendInput {
  config: AdPlatformConfig;
  ref: RefTrackingRow;
  clickId: string;
  eventName: string;
  value: number | undefined;
  eventId: string;
  now: Date;
}

/** ref_tracking.created_at（`YYYY-MM-DD HH:MM:SS` の UTC か、`…+09:00` の JST）をミリ秒にする */
export function refCreatedAtMs(createdAt: string | null | undefined, fallback: number): number {
  if (!createdAt) return fallback;
  const iso = /[zZ]|[+-]\d\d:\d\d$/.test(createdAt) ? createdAt : `${createdAt.replace(' ', 'T')}Z`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : fallback;
}

/** Google Ads の形 `yyyy-mm-dd hh:mm:ss+09:00`（JST） */
export function googleConversionDateTime(date: Date): string {
  const jst = new Date(date.getTime() + 9 * 60 * 60_000).toISOString();
  return `${jst.slice(0, 10)} ${jst.slice(11, 19)}+09:00`;
}

async function postJson(label: string, url: string, headers: Record<string, string>, body: unknown): Promise<void> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`${label} error: ${res.status} ${text}`);
  }
  await res.body?.cancel();
}

const SENDERS: Record<AdPlatformName, (input: SendInput) => Promise<void>> = {
  async meta({ config, ref, clickId, eventName, value, eventId, now }) {
    const event: Record<string, unknown> = {
      event_name: eventName,
      event_time: Math.floor(now.getTime() / 1000),
      event_id: eventId,
      action_source: 'website',
      user_data: {
        fbc: `fb.1.${refCreatedAtMs(ref.createdAt, now.getTime())}.${clickId}`,
        client_ip_address: ref.ipAddress || undefined,
        client_user_agent: ref.userAgent || undefined,
      },
    };
    if (value) event.custom_data = { currency: 'JPY', value };
    const body: Record<string, unknown> = { data: [event], access_token: config.access_token };
    if (config.test_event_code) body.test_event_code = config.test_event_code;
    await postJson('Meta CAPI', `https://graph.facebook.com/v21.0/${encodeURIComponent(String(config.pixel_id ?? ''))}/events`, {}, body);
  },

  async x() {
    throw new Error(X_NOT_SUPPORTED_MESSAGE);
  },

  async google({ config, clickId, value, now }) {
    const customerId = String(config.customer_id ?? '');
    await postJson(
      'Google Ads API',
      `https://googleads.googleapis.com/v17/customers/${encodeURIComponent(customerId)}:uploadClickConversions`,
      { Authorization: `Bearer ${config.oauth_token ?? ''}`, 'developer-token': String(config.developer_token ?? '') },
      {
        conversions: [
          {
            gclid: clickId,
            conversion_action: `customers/${customerId}/conversionActions/${config.conversion_action_id ?? ''}`,
            conversion_date_time: googleConversionDateTime(now),
            ...(value ? { conversion_value: value, currency_code: 'JPY' } : {}),
          },
        ],
        partial_failure: true,
      },
    );
  },

  async tiktok({ config, ref, clickId, eventName, value, eventId, now }) {
    await postJson(
      'TikTok Events API',
      'https://business-api.tiktok.com/open_api/v1.3/event/track/',
      { 'Access-Token': String(config.access_token ?? '') },
      {
        pixel_code: config.pixel_code,
        event: eventName,
        event_id: eventId,
        timestamp: now.toISOString(),
        context: { user_agent: ref.userAgent || '', ip: ref.ipAddress || '' },
        properties: { ttclid: clickId, ...(value ? { currency: 'JPY', value } : {}) },
      },
    );
  },
};
