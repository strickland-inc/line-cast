// スタッフの Google カレンダーの接続（OAuth とサービスアカウント）。
// トークンは calendar/connections.ts の upsertStaffConnection が暗号化して保存する。
import type { Context } from 'hono';
import { db, sql } from 'void/db';
import { env } from 'void/env';
import { resolveCorsOrigin } from '../auth';
import {
  buildGoogleOAuthAuthorizationUrl,
  exchangeGoogleOAuthCode,
  getStaffConnectionRow,
  googleCredentialsFromEnv,
  googleOAuthConfigured,
  googleServiceAccountConfigured,
  GoogleCalendarClient,
  openToken,
  revokeGoogleOAuthToken,
  signGoogleOAuthState,
  upsertStaffConnection,
  verifyCalendarConnection,
  verifyGoogleOAuthState,
} from '../calendar';
import { readJsonBody, staffInAccount } from './salon-common';
import { salonStaffAdmin } from './salon-admin';

export const GOOGLE_OAUTH_CALLBACK_PATH = '/api/booking/google-calendar/oauth/callback';
const STATE_TTL_MS = 10 * 60_000;
const FALLBACK_ADMIN_URL = 'https://your-admin.pages.dev';

function redirectUri(requestUrl: string): string {
  return new URL(GOOGLE_OAUTH_CALLBACK_PATH, requestUrl).toString();
}

/**
 * 接続のあとに戻る管理画面の URL。
 * ADMIN_PUBLIC_URL はパス（basePath）を持つことがあるので、同じ origin ならそちらを使う。
 */
export function adminCalendarReturnUrl(staffId: string | null, result: 'connected' | 'denied' | 'error', adminOrigin?: string): string {
  let publicUrl: URL | undefined;
  try {
    publicUrl = env.ADMIN_PUBLIC_URL ? new URL(env.ADMIN_PUBLIC_URL) : undefined;
  } catch {
    publicUrl = undefined;
  }
  const base =
    adminOrigin && publicUrl && adminOrigin === publicUrl.origin
      ? env.ADMIN_PUBLIC_URL!
      : (adminOrigin ?? env.ADMIN_PUBLIC_URL ?? FALLBACK_ADMIN_URL);
  const baseUrl = new URL(base);
  const basePath = baseUrl.pathname === '/' ? '' : baseUrl.pathname.replace(/\/+$/, '');
  // 画面は /admin の下にある。ADMIN_PUBLIC_URL が /admin で終わっていなければ足す（足さないと戻り先が 404 になる）
  const adminPath = basePath.endsWith('/admin') ? basePath : `${basePath}/admin`;
  const url = new URL(`${adminPath}/booking/staff/shifts`, baseUrl.origin);
  if (staffId) url.searchParams.set('staff_id', staffId);
  url.searchParams.set('google', result);
  return url.toString();
}

/** OAuth の認可 URL を作る（コールバックが暗号化の鍵の無さで落ちると google=error に戻る）。state は env API_KEY で署名し、10 分で切れる。adminOrigin は CORS が許す Origin だけ */
export const oauthStart = salonStaffAdmin(async (c, accountId, staffId) => {
  const credentials = googleCredentialsFromEnv();
  if (!googleOAuthConfigured(credentials)) return c.json({ error: 'google_oauth_not_configured' }, 503);
  // refresh token を平文で置かないため、暗号化の鍵が無ければ接続を始めさせない
  if (!env.TOKEN_ENCRYPTION_KEY?.trim()) return c.json({ error: 'token_encryption_not_configured' }, 503);
  const origin = c.req.header('Origin');
  const adminOrigin =
    origin && resolveCorsOrigin({ ADMIN_ORIGIN: env.ADMIN_ORIGIN }, origin, c.req.url) === origin ? origin : undefined;
  const state = await signGoogleOAuthState(
    { accountId, staffId, expiresAt: Date.now() + STATE_TTL_MS, ...(adminOrigin ? { adminOrigin } : {}) },
    env.API_KEY,
  );
  return c.json({
    authorization_url: buildGoogleOAuthAuthorizationUrl({ clientId: credentials.oauthClientId!, redirectUri: redirectUri(c.req.url), state }),
  });
});

/**
 * Google からの戻り（公開。guard.ts の GET だけの例外）。署名と期限つきの state でスタッフとアカウントに結ぶ。
 * code を交換し、primary に FreeBusy を試してから接続を保存する。どの失敗も google=error で管理画面へ戻す。
 */
export async function oauthCallback(c: Context): Promise<Response> {
  let staffId: string | null = null;
  let adminOrigin: string | undefined;
  try {
    const state = c.req.query('state');
    if (!state) throw new Error('google_oauth_state_missing');
    const payload = await verifyGoogleOAuthState(state, env.API_KEY);
    staffId = payload.staffId;
    adminOrigin = payload.adminOrigin;
    if (c.req.query('error')) return c.redirect(adminCalendarReturnUrl(staffId, 'denied', adminOrigin));
    const code = c.req.query('code');
    const credentials = googleCredentialsFromEnv();
    if (!code || !googleOAuthConfigured(credentials)) throw new Error('google_oauth_callback_invalid');
    if (!(await staffInAccount(payload.staffId, payload.accountId))) throw new Error('google_oauth_staff_invalid');
    const token = await exchangeGoogleOAuthCode({
      code,
      clientId: credentials.oauthClientId!,
      clientSecret: credentials.oauthClientSecret!,
      redirectUri: redirectUri(c.req.url),
    });
    const now = new Date();
    await new GoogleCalendarClient('primary', token.accessToken).getFreeBusy(now.toISOString(), new Date(now.getTime() + 60_000).toISOString());
    await upsertStaffConnection({
      lineAccountId: payload.accountId,
      staffId: payload.staffId,
      calendarId: 'primary',
      authType: 'oauth',
      accessToken: token.accessToken,
      refreshToken: token.refreshToken,
      lastVerifiedAt: now.toISOString(),
    });
    return c.redirect(adminCalendarReturnUrl(staffId, 'connected', adminOrigin));
  } catch (error) {
    console.error('[booking] Google Calendar OAuth callback failed', error);
    return c.redirect(adminCalendarReturnUrl(staffId, 'error', adminOrigin));
  }
}

export const getStaffCalendar = salonStaffAdmin(async (c, accountId, staffId) => {
  const connection =
    (await db.get(sql`
      SELECT id, calendar_id, auth_type, is_active, last_verified_at, last_error
        FROM google_calendar_connections
       WHERE line_account_id = ${accountId} AND staff_id = ${staffId} AND is_active = 1
       LIMIT 1`)) ?? null;
  return c.json({
    connection,
    service_account: { configured: googleServiceAccountConfigured(), email: env.GOOGLE_SERVICE_ACCOUNT_EMAIL ?? null },
    oauth: { configured: googleOAuthConfigured() },
  });
});

/** サービスアカウント方式で接続する。先に FreeBusy で読めることを確かめる */
export const putStaffCalendar = salonStaffAdmin(async (c, accountId, staffId) => {
  const body = (await readJsonBody(c)) ?? {};
  const calendarId = typeof body.calendar_id === 'string' ? body.calendar_id.trim() : '';
  if (!calendarId || calendarId.length > 1024 || /[\r\n]/.test(calendarId)) return c.json({ error: 'invalid_calendar_id' }, 422);
  try {
    await verifyCalendarConnection({
      id: 'unsaved',
      calendarId,
      authType: 'service_account',
      accessToken: null,
      refreshToken: null,
      apiKey: null,
      hasPlaintextSecrets: false,
    });
  } catch (error) {
    console.error('[booking] Google Calendar verification failed', error);
    const notConfigured = error instanceof Error && error.message === 'google_service_account_not_configured';
    return notConfigured
      ? c.json({ error: 'service_account_not_configured' }, 503)
      : c.json({ error: 'calendar_not_accessible' }, 422);
  }
  const now = new Date().toISOString();
  await upsertStaffConnection({
    lineAccountId: accountId,
    staffId,
    calendarId,
    authType: 'service_account',
    accessToken: null,
    refreshToken: null,
    lastVerifiedAt: now,
  });
  return c.json({ ok: true, calendar_id: calendarId, last_verified_at: now });
});

/** 接続を解除する。OAuth ならトークンを失効させる（失敗はログだけ）。行は消さず is_active=0 にしてトークンを消す */
export const deleteStaffCalendar = salonStaffAdmin(async (c, accountId, staffId) => {
  const row = await getStaffConnectionRow(accountId, staffId);
  if (row?.authType === 'oauth') {
    try {
      const token = (await openToken(row.refreshToken)) ?? (await openToken(row.accessToken));
      if (token) await revokeGoogleOAuthToken(token);
    } catch (error) {
      console.error('[booking] Google OAuth revoke failed during disconnect', error);
    }
  }
  await db.run(sql`
    UPDATE google_calendar_connections
       SET is_active = 0, access_token = NULL, refresh_token = NULL,
           updated_at = strftime('%Y-%m-%dT%H:%M:%f', 'now', '+9 hours')
     WHERE line_account_id = ${accountId} AND staff_id = ${staffId} AND is_active = 1`);
  return c.json({ ok: true });
});
