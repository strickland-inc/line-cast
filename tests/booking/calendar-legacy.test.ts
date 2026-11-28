import { calendarBookings, googleCalendarConnections } from '@schema';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { call, cookieSession, createFriend, createStaff, setEnv, testDb } from '../helpers';
import type { StaffRow } from '../helpers/factories';
import { mockGoogle, TEST_TOKEN_KEY } from './helpers';

let member: StaffRow;

beforeEach(async () => {
  member = await createStaff({ role: 'staff' });
  setEnv({ TOKEN_ENCRYPTION_KEY: TEST_TOKEN_KEY });
});

async function connect(body: Record<string, unknown>) {
  return call('POST', '/api/integrations/google-calendar/connect', { bearer: member.apiKey, json: body });
}

describe('接続 /api/integrations/google-calendar', () => {
  it('登録するとトークンを暗号化して保存し、一覧にはトークンを出さない', async () => {
    const res = await connect({ calendarId: 'cal@example.test', authType: 'api_key', accessToken: 'tok-1', apiKey: 'key-1' });
    expect(res.status).toBe(201);
    const { data } = res.json();
    expect(data).toMatchObject({ calendarId: 'cal@example.test', authType: 'api_key', isActive: true });
    const [row] = await testDb().select().from(googleCalendarConnections).where(eq(googleCalendarConnections.id, data.id));
    expect(row!.accessToken).toMatch(/^enc:v1:/);
    expect(row!.apiKey).toMatch(/^enc:v1:/);

    const list = await call('GET', '/api/integrations/google-calendar', { bearer: member.apiKey });
    expect(list.status).toBe(200);
    expect(list.json().data).toEqual([expect.objectContaining({ id: data.id, calendarId: 'cal@example.test' })]);
    expect(list.text).not.toContain('enc:v1');
  });

  it('calendarId が無ければ 400、暗号化の鍵が無ければ 503', async () => {
    expect((await connect({})).json()).toEqual({ success: false, error: 'calendarId is required' });
    setEnv({ TOKEN_ENCRYPTION_KEY: undefined });
    const res = await connect({ calendarId: 'c', accessToken: 't' });
    expect(res.status).toBe(503);
    expect(res.json()).toEqual({ success: false, error: 'token_encryption_not_configured' });
  });

  it('認証なしは 401', async () => {
    expect((await call('GET', '/api/integrations/google-calendar')).status).toBe(401);
    expect((await call('POST', '/api/integrations/google-calendar/book', { json: {} })).status).toBe(401);
  });

  it('DELETE は物理削除し、予約も消える', async () => {
    const { data } = (await connect({ calendarId: 'c', authType: 'api_key' })).json();
    await call('POST', '/api/integrations/google-calendar/book', {
      bearer: member.apiKey,
      json: { connectionId: data.id, title: 't', startAt: '2026-12-01T10:00:00+09:00', endAt: '2026-12-01T11:00:00+09:00' },
    });
    const res = await call('DELETE', `/api/integrations/google-calendar/${data.id}`, { ...cookieSession(member.apiKey) });
    expect(res.json()).toEqual({ success: true, data: null });
    expect(await testDb().select().from(calendarBookings)).toHaveLength(0);
  });
});

describe('枠と予約', () => {
  it('D1 の予約（JST の午前を含む）と Google の予定を埋まりにする', async () => {
    const google = mockGoogle();
    google.on('POST', '/calendar/v3/freeBusy', {
      json: { calendars: { c: { busy: [{ start: '2026-12-01T03:00:00Z', end: '2026-12-01T04:00:00Z' }] } } },
    });
    google.on('GET', '/calendar/v3/calendars/c/events', { json: { items: [] } });
    google.on('POST', '/calendar/v3/calendars/c/events', { json: { id: 'evt-1' } });
    const { data: conn } = (await connect({ calendarId: 'c', authType: 'api_key', accessToken: 'tok' })).json();

    const booked = await call('POST', '/api/integrations/google-calendar/book', {
      bearer: member.apiKey,
      json: { connectionId: conn.id, title: '相談', startAt: '2026-12-01T10:00:00+09:00', endAt: '2026-12-01T11:00:00+09:00', metadata: { a: 1 } },
    });
    expect(booked.status).toBe(201);
    expect(booked.json().data).toMatchObject({ eventId: 'evt-1', status: 'confirmed', title: '相談' });
    expect(booked.json().data).not.toHaveProperty('metadata');
    // 保存したトークンを復号して Google に渡す
    expect(google.calls('POST', '/calendar/v3/calendars/c/events')[0]!.headers.get('authorization')).toBe('Bearer tok');

    const res = await call('GET', `/api/integrations/google-calendar/slots?connectionId=${conn.id}&date=2026-12-01&startHour=9&endHour=13`, {
      bearer: member.apiKey,
    });
    expect(res.status).toBe(200);
    expect(res.json().data.map((s: { available: boolean }) => s.available)).toEqual([true, false, true, false]);
    expect(res.json().data[0].startAt).toBe('2026-12-01T09:00:00.000+09:00');

    const list = await call('GET', `/api/integrations/google-calendar/bookings?connectionId=${conn.id}`, { bearer: member.apiKey });
    expect(list.json().data[0]).toMatchObject({ metadata: { a: 1 }, eventId: 'evt-1' });
  });

  it('Google が失敗しても D1 だけで枠を返す', async () => {
    const google = mockGoogle();
    google.on('POST', '/calendar/v3/freeBusy', { status: 500, json: {} });
    const { data: conn } = (await connect({ calendarId: 'c', authType: 'api_key', accessToken: 'tok' })).json();
    const res = await call('GET', `/api/integrations/google-calendar/slots?connectionId=${conn.id}&date=2026-12-01&startHour=9&endHour=10`, {
      bearer: member.apiKey,
    });
    expect(res.json().data).toEqual([{ startAt: '2026-12-01T09:00:00.000+09:00', endAt: '2026-12-01T10:00:00.000+09:00', available: true }]);
  });

  it('入力の誤り', async () => {
    const bad = await call('GET', '/api/integrations/google-calendar/slots?date=2026-12-01', { bearer: member.apiKey });
    expect(bad.json()).toEqual({ success: false, error: 'connectionId and date are required' });
    const zero = await call('GET', '/api/integrations/google-calendar/slots?connectionId=x&date=2026-12-01&slotMinutes=0', { bearer: member.apiKey });
    expect(zero.status).toBe(400);
    const missing = await call('GET', '/api/integrations/google-calendar/slots?connectionId=x&date=2026-12-01', { bearer: member.apiKey });
    expect(missing.status).toBe(404);
    const book = await call('POST', '/api/integrations/google-calendar/book', { bearer: member.apiKey, json: { title: 'x' } });
    expect(book.json()).toEqual({ success: false, error: 'connectionId, title, startAt, endAt are required' });
    const status = await call('PUT', '/api/integrations/google-calendar/bookings/b1/status', { bearer: member.apiKey, json: { status: 'nope' } });
    expect(status.status).toBe(400);
  });

  it('cancelled にすると Google の予定を消す', async () => {
    const google = mockGoogle();
    google.on('POST', '/calendar/v3/calendars/c/events', { json: { id: 'evt-9' } });
    google.on('DELETE', '/calendar/v3/calendars/c/events/evt-9', { status: 204 });
    const friend = await createFriend();
    const { data: conn } = (await connect({ calendarId: 'c', authType: 'api_key', accessToken: 'tok' })).json();
    const { data: booking } = (
      await call('POST', '/api/integrations/google-calendar/book', {
        bearer: member.apiKey,
        json: { connectionId: conn.id, friendId: friend.id, title: 't', startAt: '2026-12-01T10:00:00+09:00', endAt: '2026-12-01T11:00:00+09:00' },
      })
    ).json();
    const res = await call('PUT', `/api/integrations/google-calendar/bookings/${booking.id}/status`, { bearer: member.apiKey, json: { status: 'cancelled' } });
    expect(res.json()).toEqual({ success: true, data: null });
    expect(google.calls('DELETE')).toHaveLength(1);
    const byFriend = await call('GET', `/api/integrations/google-calendar/bookings?friendId=${friend.id}`, { bearer: member.apiKey });
    expect(byFriend.json().data[0].status).toBe('cancelled');
  });
});
