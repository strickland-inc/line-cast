// google_calendar_connections の読み書きと、予約（bookings）の Google 同期。
// トークンの列（access_token、refresh_token、api_key）は token-crypto.ts で暗号化して書き、読むときに戻す。
// line-harness-oss が平文で入れた行はそのまま読め、次に書くとき（トークンの更新を含む）に暗号化する。
import { googleCalendarConnections } from '@schema';
import { db, eq, sql } from 'void/db';
import { env } from 'void/env';
import { jstNow } from '../time';
import {
  GoogleCalendarClient,
  googleCredentialsFromEnv,
  getGoogleServiceAccountToken,
  refreshGoogleOAuthAccessToken,
  type BusyInterval,
  type GoogleCredentials,
} from './google';
import { decryptToken, encryptToken, isEncryptedToken } from './token-crypto';

export type ConnectionRow = typeof googleCalendarConnections.$inferSelect;

/** トークンを復号した接続 */
export interface CalendarConnection {
  id: string;
  calendarId: string;
  authType: string;
  accessToken: string | null;
  refreshToken: string | null;
  apiKey: string | null;
  /** 平文のまま残っている列があるか（次に書くときに暗号化する） */
  hasPlaintextSecrets: boolean;
}

function encryptionKey(): string | undefined {
  return env.TOKEN_ENCRYPTION_KEY?.trim() || undefined;
}

/** 保存する前のトークンを暗号化する。鍵が無ければ TokenEncryptionUnavailableError */
export async function sealToken(value: string | null | undefined): Promise<string | null> {
  return encryptToken(value ?? null, encryptionKey());
}

export async function openToken(value: string | null | undefined): Promise<string | null> {
  return decryptToken(value ?? null, encryptionKey());
}

function plaintext(value: string | null): boolean {
  return Boolean(value) && !isEncryptedToken(value);
}

export async function decryptConnection(row: Pick<ConnectionRow, 'id' | 'calendarId' | 'authType' | 'accessToken' | 'refreshToken' | 'apiKey'>): Promise<CalendarConnection> {
  return {
    id: row.id,
    calendarId: row.calendarId,
    authType: row.authType,
    accessToken: await openToken(row.accessToken),
    refreshToken: await openToken(row.refreshToken),
    apiKey: await openToken(row.apiKey),
    hasPlaintextSecrets: plaintext(row.accessToken) || plaintext(row.refreshToken) || plaintext(row.apiKey),
  };
}

/**
 * 平文のまま残った行を暗号化し直す（鍵があるときだけ）。失敗しても呼び出し元を止めない。
 * 「次に書くとき」の1つ。トークンを使うたびに呼ぶので、使われた接続から順に暗号化される。
 */
export async function resealIfPlaintext(connection: CalendarConnection): Promise<void> {
  if (!connection.hasPlaintextSecrets || !encryptionKey()) return;
  try {
    await db
      .update(googleCalendarConnections)
      .set({
        accessToken: await sealToken(connection.accessToken),
        refreshToken: await sealToken(connection.refreshToken),
        apiKey: await sealToken(connection.apiKey),
        updatedAt: jstNow(),
      })
      .where(eq(googleCalendarConnections.id, connection.id));
    connection.hasPlaintextSecrets = false;
  } catch (error) {
    console.error(`[calendar] re-encrypting connection ${connection.id} failed`, error);
  }
}

export async function clientForConnection(
  connection: CalendarConnection,
  credentials: GoogleCredentials = googleCredentialsFromEnv(),
): Promise<GoogleCalendarClient> {
  let accessToken: string | null | undefined;
  if (connection.authType === 'service_account') {
    accessToken = await getGoogleServiceAccountToken(credentials);
  } else if (connection.authType === 'oauth' && connection.refreshToken) {
    const clientId = credentials.oauthClientId?.trim();
    const clientSecret = credentials.oauthClientSecret?.trim();
    if (!clientId || !clientSecret) throw new Error('google_oauth_client_not_configured');
    // access_token の期限の列が無いので、使うたびに取り直す
    accessToken = await refreshGoogleOAuthAccessToken({ refreshToken: connection.refreshToken, clientId, clientSecret });
  } else {
    accessToken = connection.accessToken;
  }
  if (!accessToken) throw new Error('google_calendar_access_token_missing');
  await resealIfPlaintext(connection);
  return new GoogleCalendarClient(connection.calendarId, accessToken);
}

// ─── スタッフの接続（サロン予約） ───────────────────────────────────────────

export async function getStaffConnectionRow(lineAccountId: string, staffId: string): Promise<ConnectionRow | null> {
  const row = await db.get<{ id: string }>(sql`
    SELECT id FROM google_calendar_connections
     WHERE line_account_id = ${lineAccountId} AND staff_id = ${staffId} AND is_active = 1
     LIMIT 1`);
  if (!row) return null;
  const [full] = await db.select().from(googleCalendarConnections).where(eq(googleCalendarConnections.id, row.id)).limit(1);
  return full ?? null;
}

export async function getStaffCalendarConnection(lineAccountId: string, staffId: string): Promise<CalendarConnection | null> {
  const row = await getStaffConnectionRow(lineAccountId, staffId);
  return row ? decryptConnection(row) : null;
}

/** スタッフの Google の予定。接続が無ければ null。Google が失敗したら投げる */
export async function getStaffGoogleBusy(input: {
  lineAccountId: string;
  staffId: string;
  timeMin: string;
  timeMax: string;
  credentials?: GoogleCredentials;
}): Promise<BusyInterval[] | null> {
  const connection = await getStaffCalendarConnection(input.lineAccountId, input.staffId);
  if (!connection) return null;
  const client = await clientForConnection(connection, input.credentials);
  return client.getFreeBusy(input.timeMin, input.timeMax);
}

/** 接続を確かめる（今から1分の FreeBusy を引く） */
export async function verifyCalendarConnection(connection: CalendarConnection, credentials?: GoogleCredentials): Promise<void> {
  const client = await clientForConnection(connection, credentials);
  const now = new Date();
  await client.getFreeBusy(now.toISOString(), new Date(now.getTime() + 60_000).toISOString());
}

/**
 * スタッフの接続を保存する（OAuth のコールバックとサービスアカウントの接続）。
 * 有効な接続が既にあれば UPDATE、無ければ INSERT。トークンは暗号化して書く。
 */
export async function upsertStaffConnection(input: {
  lineAccountId: string;
  staffId: string;
  calendarId: string;
  authType: 'oauth' | 'service_account';
  accessToken: string | null;
  refreshToken: string | null;
  lastVerifiedAt: string;
}): Promise<{ id: string }> {
  const accessToken = await sealToken(input.accessToken);
  const refreshToken = await sealToken(input.refreshToken);
  const now = jstNow();
  const existing = await db.get<{ id: string }>(sql`
    SELECT id FROM google_calendar_connections WHERE staff_id = ${input.staffId} AND is_active = 1 LIMIT 1`);
  if (existing) {
    await db
      .update(googleCalendarConnections)
      .set({
        lineAccountId: input.lineAccountId,
        calendarId: input.calendarId,
        authType: input.authType,
        accessToken,
        refreshToken,
        apiKey: null,
        isActive: 1,
        lastVerifiedAt: input.lastVerifiedAt,
        lastError: null,
        updatedAt: now,
      })
      .where(eq(googleCalendarConnections.id, existing.id));
    return { id: existing.id };
  }
  const id = crypto.randomUUID();
  await db.insert(googleCalendarConnections).values({
    id,
    calendarId: input.calendarId,
    lineAccountId: input.lineAccountId,
    staffId: input.staffId,
    accessToken,
    refreshToken,
    apiKey: null,
    authType: input.authType,
    isActive: 1,
    lastVerifiedAt: input.lastVerifiedAt,
    lastError: null,
    createdAt: now,
    updatedAt: now,
  });
  return { id };
}

// ─── 予約の同期 ─────────────────────────────────────────────────────────────

/**
 * 予約が confirmed になったら Google に予定を作る。
 * external_event_id が空で、スタッフの有効な接続があるときだけ。event id は予約 UUID のハイフン抜き。
 */
export async function syncConfirmedBookingToGoogle(
  bookingId: string,
  options: { addGoogleMeet?: boolean; credentials?: GoogleCredentials } = {},
): Promise<{ synced: boolean; eventId?: string; calendarId?: string; meetUrl?: string }> {
  const row = await db.get<{
    id: string;
    starts_at: string;
    ends_at: string;
    customer_note: string | null;
    external_event_id: string | null;
    friend_name: string | null;
    menu_name: string;
    staff_name: string;
    connection_id: string | null;
  }>(sql`
    SELECT b.id, b.starts_at, b.ends_at, b.customer_note, b.external_event_id,
           f.display_name AS friend_name, m.name AS menu_name, s.display_name AS staff_name,
           gc.id AS connection_id
      FROM bookings b
      INNER JOIN friends f ON f.id = b.friend_id
      INNER JOIN menus m ON m.id = b.menu_id
      INNER JOIN staff s ON s.id = b.staff_id
      LEFT JOIN google_calendar_connections gc
        ON gc.line_account_id = b.line_account_id AND gc.staff_id = b.staff_id AND gc.is_active = 1
     WHERE b.id = ${bookingId} AND b.status = 'confirmed'`);
  if (!row || row.external_event_id || !row.connection_id) return { synced: false };
  const [connectionRow] = await db
    .select()
    .from(googleCalendarConnections)
    .where(eq(googleCalendarConnections.id, row.connection_id))
    .limit(1);
  if (!connectionRow) return { synced: false };
  const connection = await decryptConnection(connectionRow);
  const client = await clientForConnection(connection, options.credentials);
  const created = await client.createEvent({
    externalId: row.id.replace(/-/g, '').toLowerCase(),
    summary: `${row.friend_name ?? 'お客様'}｜${row.menu_name}`,
    start: row.starts_at,
    end: row.ends_at,
    description: [`LINE CAST予約（担当: ${row.staff_name}）`, `予約ID: ${row.id}`, row.customer_note ? `メモ: ${row.customer_note}` : '']
      .filter(Boolean)
      .join('\n'),
    addGoogleMeet: options.addGoogleMeet,
  });
  await db.run(sql`
    UPDATE bookings
       SET external_event_id = ${created.eventId}, external_calendar_id = ${connection.calendarId},
           updated_at = strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours')
     WHERE id = ${bookingId} AND external_event_id IS NULL`);
  return { synced: true, eventId: created.eventId, calendarId: connection.calendarId, meetUrl: created.meetUrl };
}

/** 予約の Google の予定を消す。予定か接続が無ければ何もしない */
export async function removeBookingFromGoogle(bookingId: string, credentials?: GoogleCredentials): Promise<void> {
  const row = await db.get<{ external_event_id: string | null; external_calendar_id: string | null; connection_id: string | null }>(sql`
    SELECT b.external_event_id, b.external_calendar_id, gc.id AS connection_id
      FROM bookings b
      LEFT JOIN google_calendar_connections gc
        ON gc.calendar_id = b.external_calendar_id AND gc.staff_id = b.staff_id AND gc.is_active = 1
     WHERE b.id = ${bookingId}`);
  if (!row?.external_event_id || !row.external_calendar_id || !row.connection_id) return;
  const [connectionRow] = await db
    .select()
    .from(googleCalendarConnections)
    .where(eq(googleCalendarConnections.id, row.connection_id))
    .limit(1);
  if (!connectionRow) return;
  const connection = await decryptConnection(connectionRow);
  const client = await clientForConnection({ ...connection, calendarId: row.external_calendar_id }, credentials);
  await client.deleteEvent(row.external_event_id);
}
