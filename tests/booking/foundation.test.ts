import { googleCalendarConnections } from '@schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import { liffChannelCandidates, verifyLiffCaller } from '../../src/server/booking/liff-auth';
import { computeSlots } from '../../src/server/booking/availability';
import { getStaffCalendarConnection } from '../../src/server/calendar/connections';
import {
  decryptToken,
  encryptToken,
  isEncryptedToken,
  TokenEncryptionUnavailableError,
} from '../../src/server/calendar/token-crypto';
import { signGoogleOAuthState, verifyGoogleOAuthState } from '../../src/server/calendar/google';
import { createLineAccount, lineApi, setEnv, testDb } from '../helpers';
import { mockGoogle, mockLiffTokens, TEST_TOKEN_KEY } from './helpers';

describe('トークンの暗号化（AES-GCM）', () => {
  it('暗号化して戻せる。毎回 iv が変わる', async () => {
    const a = await encryptToken('refresh-1', TEST_TOKEN_KEY);
    const b = await encryptToken('refresh-1', TEST_TOKEN_KEY);
    expect(a).toMatch(/^enc:v1:/);
    expect(a).not.toBe(b);
    expect(await decryptToken(a, TEST_TOKEN_KEY)).toBe('refresh-1');
  });

  it('鍵が base64 の 32 バイトでなくても使える（SHA-256 で鍵にする）', async () => {
    const sealed = await encryptToken('x', 'a passphrase');
    expect(await decryptToken(sealed, 'a passphrase')).toBe('x');
  });

  it('違う鍵や改ざんは復号できない', async () => {
    const sealed = (await encryptToken('secret', TEST_TOKEN_KEY))!;
    await expect(decryptToken(sealed, 'other-key')).rejects.toThrow('token_decrypt_failed');
    await expect(decryptToken(`${sealed.slice(0, -2)}AA`, TEST_TOKEN_KEY)).rejects.toThrow('token_decrypt_failed');
  });

  it('古い平文はそのまま読む。鍵が無ければ書けない', async () => {
    expect(await decryptToken('legacy-plain', undefined)).toBe('legacy-plain');
    await expect(encryptToken('x', undefined)).rejects.toBeInstanceOf(TokenEncryptionUnavailableError);
    expect(await encryptToken(null, undefined)).toBeNull();
  });

  it('平文の接続は、使ったときに暗号化し直す', async () => {
    setEnv({ TOKEN_ENCRYPTION_KEY: TEST_TOKEN_KEY, GOOGLE_OAUTH_CLIENT_ID: 'cid', GOOGLE_OAUTH_CLIENT_SECRET: 'csecret' });
    const account = await createLineAccount();
    await testDb().insert(googleCalendarConnections).values({
      id: 'conn-1',
      calendarId: 'primary',
      lineAccountId: account.id,
      staffId: 'staff-1',
      authType: 'oauth',
      refreshToken: 'plain-refresh',
      isActive: 1,
    });
    const google = mockGoogle().calendarDefaults();
    const { getStaffGoogleBusy } = await import('../../src/server/calendar/connections');
    await getStaffGoogleBusy({ lineAccountId: account.id, staffId: 'staff-1', timeMin: new Date().toISOString(), timeMax: new Date(Date.now() + 60_000).toISOString() });
    expect(google.calls('POST', '/token')[0]!.form().get('refresh_token')).toBe('plain-refresh');
    const [row] = await testDb().select().from(googleCalendarConnections).where(eq(googleCalendarConnections.id, 'conn-1'));
    expect(isEncryptedToken(row!.refreshToken)).toBe(true);
    expect((await getStaffCalendarConnection(account.id, 'staff-1'))!.refreshToken).toBe('plain-refresh');
  });
});

describe('Google OAuth の state', () => {
  it('署名を確かめ、期限切れと改ざんを拒む', async () => {
    const now = new Date('2026-11-26T00:00:00Z');
    const state = await signGoogleOAuthState({ accountId: 'a', staffId: 's', expiresAt: now.getTime() + 600_000 }, 'k');
    expect(await verifyGoogleOAuthState(state, 'k', now)).toMatchObject({ accountId: 'a', staffId: 's' });
    await expect(verifyGoogleOAuthState(state, 'other', now)).rejects.toThrow();
    await expect(verifyGoogleOAuthState(state, 'k', new Date(now.getTime() + 700_000))).rejects.toThrow();
    await expect(verifyGoogleOAuthState(`${state}x`, 'k', now)).rejects.toThrow();
  });
});

describe('LIFF の本人確認', () => {
  it('narrow は env とアカウントの login_channel_id だけ、wide は channel_id と LIFF ID の前半も試す', async () => {
    await createLineAccount({ loginChannelId: '3000000001', channelId: '2000000099', liffId: '4000000001-abc' });
    expect(await liffChannelCandidates('narrow')).toEqual(['1000000000', '3000000001']);
    expect(await liffChannelCandidates('wide')).toEqual(['1000000000', '3000000001', '2000000099', '4000000001', '0000000000']);
  });

  it('通ったチャネルの sub を返す。トークンが無い・通らないなら null', async () => {
    mockLiffTokens({ 'good-token': 'Uabc' });
    expect(await verifyLiffCaller('Bearer good-token', 'narrow')).toBe('Uabc');
    expect(await verifyLiffCaller('Bearer bad-token', 'narrow')).toBeNull();
    expect(await verifyLiffCaller(undefined, 'narrow')).toBeNull();
    expect(await verifyLiffCaller('Basic x', 'narrow')).toBeNull();
    // 検証前のトークンの aud は候補に入れない（偽造した aud を信じない）
    const forged = `x.${btoa(JSON.stringify({ aud: '9999999999' }))}.y`;
    await verifyLiffCaller(`Bearer ${forged}`, 'wide');
    expect(lineApi.calls('POST', '/oauth2/v2.1/verify').map((r) => r.form().get('client_id'))).not.toContain('9999999999');
  });
});

describe('空き枠の計算', () => {
  it('予定を引き、所要時間と後バッファが収まる 30 分刻みの開始時刻を返す', () => {
    const slots = computeSlots({
      working: [{ start: '10:00', end: '13:00' }],
      busy: [{ start: '11:00', end: '11:30' }],
      menu: { duration_minutes: 30, buffer_after_minutes: 15 },
      granularityMinutes: 30,
    });
    expect(slots).toEqual([
      { start: '10:00', end: '10:30' },
      { start: '11:30', end: '12:00' },
      { start: '12:00', end: '12:30' },
    ]);
  });
});
