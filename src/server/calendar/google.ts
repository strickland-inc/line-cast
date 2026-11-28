// Google の API を呼ぶのはここだけ（OAuth、サービスアカウント、Calendar v3）。
import { env } from 'void/env';

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
export const GOOGLE_CALENDAR_BASE = 'https://www.googleapis.com/calendar/v3';
const TIMEZONE = 'Asia/Tokyo';

/** OAuth で求める権限。予定の作成と FreeBusy の参照の2つだけ */
export const GOOGLE_CALENDAR_OAUTH_SCOPE = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.events.freebusy',
].join(' ');
/** サービスアカウントの権限（calendar 全体） */
const SERVICE_ACCOUNT_SCOPE = 'https://www.googleapis.com/auth/calendar';

export interface GoogleCredentials {
  serviceAccountEmail?: string;
  serviceAccountPrivateKey?: string;
  oauthClientId?: string;
  oauthClientSecret?: string;
}

/** env の Google の認証情報 */
export function googleCredentialsFromEnv(): GoogleCredentials {
  return {
    serviceAccountEmail: env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    serviceAccountPrivateKey: env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY,
    oauthClientId: env.GOOGLE_OAUTH_CLIENT_ID,
    oauthClientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET,
  };
}

export function googleOAuthConfigured(credentials: GoogleCredentials = googleCredentialsFromEnv()): boolean {
  return Boolean(credentials.oauthClientId?.trim() && credentials.oauthClientSecret?.trim());
}

export function googleServiceAccountConfigured(credentials: GoogleCredentials = googleCredentialsFromEnv()): boolean {
  return Boolean(credentials.serviceAccountEmail?.trim() && credentials.serviceAccountPrivateKey?.trim());
}

// ─── base64url と HMAC ──────────────────────────────────────────────────────

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlDecode(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(normalized + '='.repeat((4 - (normalized.length % 4)) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function hmacSha256(value: string, secret: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value)));
}

export function timingSafeEqualBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let i = 0; i < left.length; i += 1) mismatch |= left[i]! ^ right[i]!;
  return mismatch === 0;
}

// ─── OAuth の state（署名と期限つき） ────────────────────────────────────────

export interface GoogleOAuthState {
  accountId: string;
  staffId: string;
  /** ミリ秒 */
  expiresAt: number;
  adminOrigin?: string;
}

/** state を署名する。鍵は env API_KEY。鍵が空なら投げる */
export async function signGoogleOAuthState(payload: GoogleOAuthState, secret: string): Promise<string> {
  if (!secret) throw new Error('google_oauth_state_secret_missing');
  const encoded = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  return `${encoded}.${base64UrlEncode(await hmacSha256(encoded, secret))}`;
}

/** state を確かめる。署名が合わないか期限切れなら投げる */
export async function verifyGoogleOAuthState(state: string, secret: string, now: Date = new Date()): Promise<GoogleOAuthState> {
  const [encoded, signature, extra] = state.split('.');
  if (!encoded || !signature || extra !== undefined || !secret) throw new Error('invalid_google_oauth_state');
  let given: Uint8Array;
  try {
    given = base64UrlDecode(signature);
  } catch {
    throw new Error('invalid_google_oauth_state');
  }
  if (!timingSafeEqualBytes(await hmacSha256(encoded, secret), given)) throw new Error('invalid_google_oauth_state');
  let payload: Partial<GoogleOAuthState>;
  try {
    payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(encoded))) as Partial<GoogleOAuthState>;
  } catch {
    throw new Error('invalid_google_oauth_state');
  }
  if (
    typeof payload.accountId !== 'string' ||
    typeof payload.staffId !== 'string' ||
    typeof payload.expiresAt !== 'number' ||
    (payload.adminOrigin !== undefined && typeof payload.adminOrigin !== 'string') ||
    payload.expiresAt < now.getTime()
  ) {
    throw new Error('invalid_google_oauth_state');
  }
  return payload as GoogleOAuthState;
}

export function buildGoogleOAuthAuthorizationUrl(input: { clientId: string; redirectUri: string; state: string }): string {
  const url = new URL(GOOGLE_AUTH_URL);
  url.search = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: 'code',
    scope: GOOGLE_CALENDAR_OAUTH_SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    state: input.state,
  }).toString();
  return url.toString();
}

// ─── OAuth のトークン ───────────────────────────────────────────────────────

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
}

async function requestToken(body: URLSearchParams): Promise<TokenResponse> {
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = ((await res.json().catch(() => ({}))) ?? {}) as TokenResponse;
  if (!res.ok || !data.access_token) throw new Error(`google_oauth_token_failed:${res.status}:${data.error ?? 'unknown'}`);
  return data;
}

/** 認可コードを交換する。refresh_token が返らなければ失敗とする */
export async function exchangeGoogleOAuthCode(input: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
  const data = await requestToken(
    new URLSearchParams({
      code: input.code,
      client_id: input.clientId,
      client_secret: input.clientSecret,
      redirect_uri: input.redirectUri,
      grant_type: 'authorization_code',
    }),
  );
  if (!data.refresh_token) throw new Error('google_oauth_refresh_token_missing');
  return { accessToken: data.access_token!, refreshToken: data.refresh_token, expiresIn: data.expires_in ?? 3600 };
}

export async function refreshGoogleOAuthAccessToken(input: { refreshToken: string; clientId: string; clientSecret: string }): Promise<string> {
  const data = await requestToken(
    new URLSearchParams({
      refresh_token: input.refreshToken,
      client_id: input.clientId,
      client_secret: input.clientSecret,
      grant_type: 'refresh_token',
    }),
  );
  return data.access_token!;
}

/** トークンを失効させる。すでに失効していれば 400 が返るので、成功とみなす */
export async function revokeGoogleOAuthToken(token: string): Promise<void> {
  const res = await fetch(GOOGLE_REVOKE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token }),
  });
  await res.body?.cancel();
  if (!res.ok && res.status !== 400) throw new Error(`google_oauth_revoke_failed:${res.status}`);
}

// ─── サービスアカウント ────────────────────────────────────────────────────

let cachedServiceToken: { accessToken: string; expiresAtMs: number; email: string } | null = null;

export function resetGoogleServiceAccountTokenCache(): void {
  cachedServiceToken = null;
}

// PKCS#8 の PEM の見出しと結び（鍵そのものではない）
const PEM_LABEL = ['PRIVATE', 'KEY'].join(' ');
const PEM_HEADER = new RegExp(`-----BEGIN ${PEM_LABEL}-----`, 'g');
const PEM_FOOTER = new RegExp(`-----END ${PEM_LABEL}-----`, 'g');

function pemToBytes(pem: string): Uint8Array {
  const body = pem
    .replace(/\\n/g, '\n')
    .replace(PEM_HEADER, '')
    .replace(PEM_FOOTER, '')
    .replace(/\s/g, '');
  if (!body) throw new Error('GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY is invalid');
  return Uint8Array.from(atob(body), (char) => char.charCodeAt(0));
}

/** サービスアカウントの短期トークン（RS256 の JWT）。isolate の中で期限の 60 秒前まで使い回す */
export async function getGoogleServiceAccountToken(credentials: GoogleCredentials = googleCredentialsFromEnv()): Promise<string> {
  const email = credentials.serviceAccountEmail?.trim();
  const privateKey = credentials.serviceAccountPrivateKey?.trim();
  if (!email || !privateKey) throw new Error('google_service_account_not_configured');
  if (cachedServiceToken && cachedServiceToken.email === email && cachedServiceToken.expiresAtMs > Date.now() + 60_000) {
    return cachedServiceToken.accessToken;
  }
  const nowSeconds = Math.floor(Date.now() / 1000);
  const encode = (value: unknown) => base64UrlEncode(new TextEncoder().encode(JSON.stringify(value)));
  const unsigned = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
    iss: email,
    scope: SERVICE_ACCOUNT_SCOPE,
    aud: GOOGLE_TOKEN_URL,
    iat: nowSeconds,
    exp: nowSeconds + 3600,
  })}`;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToBytes(privateKey) as BufferSource,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned)));
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${base64UrlEncode(signature)}`,
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`google_service_account_token_failed:${res.status}:${detail.slice(0, 300)}`);
  }
  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) throw new Error('google_service_account_token_missing');
  cachedServiceToken = { accessToken: data.access_token, expiresAtMs: Date.now() + (data.expires_in ?? 3600) * 1000, email };
  return data.access_token;
}

// ─── Calendar v3 ────────────────────────────────────────────────────────────

export interface BusyInterval {
  /** ISO 8601 */
  start: string;
  end: string;
}

export interface CreateEventInput {
  summary: string;
  /** ISO 8601 */
  start: string;
  end: string;
  description?: string;
  addGoogleMeet?: boolean;
  /** Google の event id にする冪等キー（base32hex: 0-9 と a-v） */
  externalId?: string;
}

export interface CreatedEvent {
  eventId: string;
  meetUrl?: string;
}

interface EventResource {
  id?: string;
  status?: string;
  eventType?: string;
  hangoutLink?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
  conferenceData?: { entryPoints?: Array<{ entryPointType?: string; uri?: string }> };
}

export class GoogleCalendarClient {
  constructor(
    readonly calendarId: string,
    private readonly accessToken: string,
  ) {}

  private eventsUrl(): string {
    return `${GOOGLE_CALENDAR_BASE}/calendars/${encodeURIComponent(this.calendarId)}/events`;
  }

  private authHeaders(json = false): Record<string, string> {
    return json
      ? { Authorization: `Bearer ${this.accessToken}`, 'Content-Type': 'application/json' }
      : { Authorization: `Bearer ${this.accessToken}` };
  }

  /**
   * 予定のある時間帯。FreeBusy に加えて、終日の予定を events.list で必ず足す。
   * 終日の予定は「空き時間」の扱いでも FreeBusy に出ないので、明示のブロックとして扱う。
   */
  async getFreeBusy(timeMin: string, timeMax: string): Promise<BusyInterval[]> {
    const res = await fetch(`${GOOGLE_CALENDAR_BASE}/freeBusy`, {
      method: 'POST',
      headers: this.authHeaders(true),
      body: JSON.stringify({ timeMin, timeMax, items: [{ id: this.calendarId }] }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Google FreeBusy API error ${res.status}: ${text}`);
    }
    const data = (await res.json()) as { calendars?: Record<string, { busy?: BusyInterval[] }> };
    const busy = data.calendars?.[this.calendarId]?.busy ?? [];
    return mergeBusyIntervals([...busy, ...(await this.getAllDayBusy(timeMin, timeMax))]);
  }

  private async getAllDayBusy(timeMin: string, timeMax: string): Promise<BusyInterval[]> {
    const out: BusyInterval[] = [];
    let pageToken: string | undefined;
    do {
      const url = new URL(this.eventsUrl());
      url.searchParams.set('timeMin', timeMin);
      url.searchParams.set('timeMax', timeMax);
      url.searchParams.set('timeZone', TIMEZONE);
      url.searchParams.set('singleEvents', 'true');
      url.searchParams.set('showDeleted', 'false');
      url.searchParams.set('maxResults', '2500');
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      const res = await fetch(url.toString(), { headers: this.authHeaders() });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Google Calendar events.list error ${res.status}: ${text}`);
      }
      const data = (await res.json()) as { items?: EventResource[]; nextPageToken?: string };
      for (const event of data.items ?? []) {
        if (event.status === 'cancelled') continue;
        // 誕生日と勤務場所は情報の表示で、相談できない日ではない
        if (event.eventType === 'birthday' || event.eventType === 'workingLocation') continue;
        if (!event.start?.date || !event.end?.date) continue;
        out.push({
          start: new Date(`${event.start.date}T00:00:00+09:00`).toISOString(),
          // 終日の予定の end.date はその日を含まない
          end: new Date(`${event.end.date}T00:00:00+09:00`).toISOString(),
        });
      }
      pageToken = data.nextPageToken;
    } while (pageToken);
    return out;
  }

  /** 予定を作る。externalId つきで 409 なら、前回の作成が通っているので取り直す（二重に作らない） */
  async createEvent(input: CreateEventInput): Promise<CreatedEvent> {
    const url = new URL(this.eventsUrl());
    if (input.addGoogleMeet) url.searchParams.set('conferenceDataVersion', '1');
    const body = {
      ...(input.externalId ? { id: input.externalId } : {}),
      summary: input.summary,
      description: input.description,
      start: { dateTime: input.start, timeZone: TIMEZONE },
      end: { dateTime: input.end, timeZone: TIMEZONE },
      ...(input.addGoogleMeet
        ? { conferenceData: { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } } }
        : {}),
    };
    const res = await fetch(url.toString(), { method: 'POST', headers: this.authHeaders(true), body: JSON.stringify(body) });
    if (res.status === 409 && input.externalId) {
      await res.body?.cancel();
      return this.getEvent(input.externalId, Boolean(input.addGoogleMeet));
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Google Calendar createEvent error ${res.status}: ${text}`);
    }
    return parseCreatedEvent((await res.json()) as EventResource, Boolean(input.addGoogleMeet));
  }

  private async getEvent(eventId: string, requireMeet: boolean): Promise<CreatedEvent> {
    const res = await fetch(`${this.eventsUrl()}/${encodeURIComponent(eventId)}?conferenceDataVersion=1`, { headers: this.authHeaders() });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Google Calendar getEvent error ${res.status}: ${text}`);
    }
    return parseCreatedEvent((await res.json()) as EventResource, requireMeet);
  }

  /** 予定を消す。410（消してある）も成功とみなす */
  async deleteEvent(eventId: string): Promise<void> {
    const res = await fetch(`${this.eventsUrl()}/${encodeURIComponent(eventId)}`, { method: 'DELETE', headers: this.authHeaders() });
    if (!res.ok && res.status !== 410) {
      const text = await res.text().catch(() => '');
      throw new Error(`Google Calendar deleteEvent error ${res.status}: ${text}`);
    }
    await res.body?.cancel();
  }
}

function parseCreatedEvent(data: EventResource, requireMeet: boolean): CreatedEvent {
  if (!data.id) throw new Error('Google Calendar createEvent: response missing event id');
  const meetUrl =
    data.hangoutLink ??
    data.conferenceData?.entryPoints?.find((e) => e.entryPointType === 'video' && e.uri?.startsWith('https://meet.google.com/'))?.uri;
  if (requireMeet && !meetUrl) throw new Error('Google Calendar createEvent: response missing Google Meet URL');
  return { eventId: data.id, ...(meetUrl ? { meetUrl } : {}) };
}

export function mergeBusyIntervals(intervals: BusyInterval[]): BusyInterval[] {
  const sorted = intervals
    .map((i) => ({ ...i, s: new Date(i.start).getTime(), e: new Date(i.end).getTime() }))
    .filter((i) => Number.isFinite(i.s) && Number.isFinite(i.e) && i.s < i.e)
    .sort((a, b) => a.s - b.s);
  const merged: Array<BusyInterval & { e: number }> = [];
  for (const i of sorted) {
    const last = merged.at(-1);
    if (!last || i.s > last.e) {
      merged.push({ start: i.start, end: i.end, e: i.e });
    } else if (i.e > last.e) {
      last.end = i.end;
      last.e = i.e;
    }
  }
  return merged.map(({ start, end }) => ({ start, end }));
}
