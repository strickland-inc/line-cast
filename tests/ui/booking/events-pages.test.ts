// /admin/events・/admin/events/new・/admin/events/edit・/admin/events/bookings の loader と action。
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import * as bookingsPage from '../../../pages/admin/events/bookings.server';
import * as editPage from '../../../pages/admin/events/edit.server';
import * as listPage from '../../../pages/admin/events/index.server';
import * as newPage from '../../../pages/admin/events/new.server';
import { lineApi, testDb } from '../../helpers';
import { insertBooking, insertEvent, insertSlot, setupEventWorld } from '../../booking/events-fixtures';
import { callPage, loadProps } from './page-app';

const draft = {
  name: '説明会',
  venue_name: '',
  venue_url: '',
  image_url: '',
  description: '',
  description_centered: false,
  max_bookings_per_friend: '',
  target_type: 'single',
  account_ids: [] as string[],
  requires_approval: true,
  cancel_deadline_hours_before: '24',
  reminder_day_before_enabled: true,
  reminder_hours_before: '',
  confirmation_message_extra: '',
  reminder_message_extra: '',
  is_published: false,
  og_title: '',
  og_description: '',
  og_image_url: '',
};

async function row<T>(query: ReturnType<typeof sql>): Promise<T> {
  const [r] = await testDb().all<T>(query);
  return r!;
}

describe('/admin/events', () => {
  it('未ログインは /admin/login へ', async () => {
    const res = await callPage(listPage, 'GET', '/admin/events');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/admin/login');
  });

  it('選択中のアカウントのイベントと、そのアカウントを含む横断のイベントを出す', async () => {
    const { staff, account, other } = await setupEventWorld();
    await insertEvent({ lineAccountId: account.id, name: '自分の' });
    await insertEvent({ lineAccountId: other.id, name: 'ほかの' });
    await insertEvent({ lineAccountId: other.id, name: '横断', targetType: 'multi-account-dedup', accountIds: JSON.stringify([other.id, account.id]) });
    const props = await loadProps(listPage, '/admin/events', { apiKey: staff.apiKey, accountId: account.id });
    expect(props.events.map((e: { name: string }) => e.name).sort()).toEqual(['横断', '自分の']);
  });

  it('アカウントが選ばれていなければ空の状態', async () => {
    const { staff } = await setupEventWorld();
    const props = await loadProps(listPage, '/admin/events', { apiKey: staff.apiKey, accountId: null });
    expect(props.account).toBeNull();
    expect(props.events).toEqual([]);
  });
});

describe('/admin/events/new', () => {
  it('作成すると下書きで作られ、編集画面へ 303', async () => {
    const { staff, account } = await setupEventWorld();
    const res = await callPage(newPage, 'POST', '/admin/events/new?create', {
      apiKey: staff.apiKey,
      accountId: account.id,
      json: { ...draft, is_published: true },
    });
    expect(res.status).toBe(303);
    const created = await row<{ id: string; is_published: number; requires_approval: number; cancel_deadline_hours_before: number }>(
      sql`SELECT id, is_published, requires_approval, cancel_deadline_hours_before FROM events WHERE line_account_id = ${account.id}`,
    );
    expect(res.headers.get('location')).toBe(`/admin/events/edit?id=${created.id}`);
    expect(created).toMatchObject({ is_published: 0, requires_approval: 1, cancel_deadline_hours_before: 24 });
  });

  it('イベント名が空なら欄の誤り', async () => {
    const { staff, account } = await setupEventWorld();
    const res = await callPage(newPage, 'POST', '/admin/events/new?create', { apiKey: staff.apiKey, accountId: account.id, json: { ...draft, name: ' ' } });
    expect(res.status).toBe(400);
    expect(res.text).toContain('イベント名は必須です');
  });

  it('横断は選択中のアカウントを必ず含めて先頭にする', async () => {
    const { staff, account, other } = await setupEventWorld();
    const res = await callPage(newPage, 'POST', '/admin/events/new?create', {
      apiKey: staff.apiKey,
      accountId: account.id,
      json: { ...draft, target_type: 'multi-account-dedup', account_ids: [other.id] },
    });
    expect(res.status).toBe(303);
    const created = await row<{ account_ids: string; line_account_id: string }>(sql`SELECT account_ids, line_account_id FROM events ORDER BY created_at DESC LIMIT 1`);
    expect(JSON.parse(created.account_ids)).toEqual([account.id, other.id]);
    expect(created.line_account_id).toBe(account.id);
  });
});

describe('/admin/events/edit', () => {
  it('ほかのアカウントのイベントは見つからない扱い', async () => {
    const { staff, account, other } = await setupEventWorld();
    const event = await insertEvent({ lineAccountId: other.id });
    const props = await loadProps(editPage, `/admin/events/edit?id=${event.id}`, { apiKey: staff.apiKey, accountId: account.id });
    expect(props.notFound).toBe(true);
    expect(props.event).toBeNull();
  });

  it('読み込みと保存（staff でもできる）', async () => {
    const { staff, account } = await setupEventWorld();
    const event = await insertEvent({ lineAccountId: account.id });
    await insertSlot({ eventId: event.id });
    const props = await loadProps(editPage, `/admin/events/edit?id=${event.id}`, { apiKey: staff.apiKey, accountId: account.id });
    expect(props.event.id).toBe(event.id);
    expect(props.slots).toHaveLength(1);

    const saved = await callPage(editPage, 'POST', `/admin/events/edit?save&id=${event.id}`, {
      apiKey: staff.apiKey,
      accountId: account.id,
      json: { ...draft, name: '改名', is_published: true, reminder_hours_before: '2', venue_url: 'https://example.test/v' },
    });
    expect(saved.status).toBe(204);
    expect(await row(sql`SELECT name, is_published, reminder_hours_before, venue_url FROM events WHERE id = ${event.id}`)).toEqual({
      name: '改名',
      is_published: 1,
      reminder_hours_before: 2,
      venue_url: 'https://example.test/v',
    });
  });

  it('URL でない会場 URL は欄の誤り', async () => {
    const { staff, account } = await setupEventWorld();
    const event = await insertEvent({ lineAccountId: account.id });
    const res = await callPage(editPage, 'POST', `/admin/events/edit?save&id=${event.id}`, {
      apiKey: staff.apiKey,
      accountId: account.id,
      json: { ...draft, venue_url: 'javascript:alert(1)' },
    });
    expect(res.status).toBe(400);
    expect(res.text).toContain('http:// か https:// で始まる URL');
  });

  it('枠の追加・停止・削除。予約がある枠は削除できない', async () => {
    const { staff, account, friend } = await setupEventWorld();
    const event = await insertEvent({ lineAccountId: account.id });
    const opts = { apiKey: staff.apiKey, accountId: account.id };
    const added = await callPage(editPage, 'POST', `/admin/events/edit?addSlots&id=${event.id}`, {
      ...opts,
      json: { slots: [{ starts_at: '2030-01-01T01:00:00.000Z', ends_at: '2030-01-01T02:00:00.000Z', capacity: 5 }] },
    });
    expect(added.status).toBe(204);
    const slot = await row<{ id: string; capacity: number }>(sql`SELECT id, capacity FROM event_slots WHERE event_id = ${event.id}`);
    expect(slot.capacity).toBe(5);

    const reversed = await callPage(editPage, 'POST', `/admin/events/edit?addSlots&id=${event.id}`, {
      ...opts,
      json: { slots: [{ starts_at: '2030-01-01T02:00:00.000Z', ends_at: '2030-01-01T01:00:00.000Z' }] },
    });
    expect(reversed.status).toBe(422);
    expect(reversed.json().error).toBe('開始時刻は終了時刻より前にしてください');

    const toggled = await callPage(editPage, 'POST', `/admin/events/edit?toggleSlot&id=${event.id}`, { ...opts, json: { slotId: slot.id, active: false } });
    expect(toggled.status).toBe(204);
    expect(await row(sql`SELECT is_active FROM event_slots WHERE id = ${slot.id}`)).toEqual({ is_active: 0 });

    const missing = await callPage(editPage, 'POST', `/admin/events/edit?toggleSlot&id=${event.id}`, { ...opts, json: { slotId: 'nope', active: true } });
    expect(missing.status).toBe(404);

    await insertBooking({ lineAccountId: account.id, eventId: event.id, slotId: slot.id, friendId: friend.id, status: 'confirmed' });
    const blocked = await callPage(editPage, 'POST', `/admin/events/edit?deleteSlot&id=${event.id}`, { ...opts, json: { slotId: slot.id } });
    expect(blocked.status).toBe(409);
    expect(blocked.json().error).toBe('予約がある枠は削除できません');
  });

  it('イベントの削除。承認待ちか確定の予約があれば 409、無ければ一覧へ 303', async () => {
    const { staff, account, friend } = await setupEventWorld();
    const event = await insertEvent({ lineAccountId: account.id });
    const slot = await insertSlot({ eventId: event.id });
    const booking = await insertBooking({ lineAccountId: account.id, eventId: event.id, slotId: slot.id, friendId: friend.id, status: 'requested' });
    const opts = { apiKey: staff.apiKey, accountId: account.id };
    const blocked = await callPage(editPage, 'POST', `/admin/events/edit?delete&id=${event.id}`, opts);
    expect(blocked.status).toBe(409);
    expect(blocked.json().error).toContain('予約が残っているため削除できません');

    await testDb().run(sql`UPDATE event_bookings SET status = 'cancelled' WHERE id = ${booking.id}`);
    const deleted = await callPage(editPage, 'POST', `/admin/events/edit?delete&id=${event.id}`, opts);
    expect(deleted.status).toBe(303);
    expect(deleted.headers.get('location')).toBe('/admin/events');
    expect((await row<{ deleted_at: string | null }>(sql`SELECT deleted_at FROM events WHERE id = ${event.id}`)).deleted_at).not.toBeNull();
  });

  it('id が無ければ action は 400', async () => {
    const { staff, account } = await setupEventWorld();
    const res = await callPage(editPage, 'POST', '/admin/events/edit?delete', { apiKey: staff.apiKey, accountId: account.id });
    expect(res.status).toBe(400);
  });
});

describe('/admin/events/bookings', () => {
  async function world() {
    const w = await setupEventWorld();
    const event = await insertEvent({ lineAccountId: w.account.id });
    const slot = await insertSlot({ eventId: event.id });
    const requested = await insertBooking({ lineAccountId: w.account.id, eventId: event.id, slotId: slot.id, friendId: w.friend.id, status: 'requested' });
    const confirmed = await insertBooking({ lineAccountId: w.account.id, eventId: event.id, slotId: slot.id, friendId: w.friend.id, status: 'confirmed' });
    lineApi.on('POST', '/v2/bot/message/push', { status: 200, json: {} });
    return { ...w, event, requested, confirmed, opts: { apiKey: w.staff.apiKey, accountId: w.account.id } };
  }

  it('状態で絞る（既定は承認待ち、all は全件、知らない値は承認待ち）', async () => {
    const w = await world();
    const base = `/admin/events/bookings?id=${w.event.id}`;
    expect((await loadProps(bookingsPage, base, w.opts)).bookings).toHaveLength(1);
    expect((await loadProps(bookingsPage, `${base}&status=all`, w.opts)).bookings).toHaveLength(2);
    const odd = await loadProps(bookingsPage, `${base}&status=bogus`, w.opts);
    expect(odd.status).toBe('requested');
    expect(odd.accountNames[w.account.id]).toBe(w.account.name);
  });

  it('拒否は理由を内部メモに残し、2回目は対応済みの文', async () => {
    const w = await world();
    const url = `/admin/events/bookings?decide&id=${w.event.id}`;
    const res = await callPage(bookingsPage, 'POST', url, { ...w.opts, json: { bookingId: w.requested.id, decision: 'reject', reason: '定員の都合' } });
    expect(res.status).toBe(204);
    const after = await row<{ status: string; internal_note: string }>(sql`SELECT status, internal_note FROM event_bookings WHERE id = ${w.requested.id}`);
    expect(after.status).toBe('rejected');
    expect(after.internal_note).toContain('定員の都合');
    const again = await callPage(bookingsPage, 'POST', url, { ...w.opts, json: { bookingId: w.requested.id, decision: 'confirm' } });
    expect(again.status).toBe(409);
    expect(again.json().error).toBe('この予約はすでに対応済みです。画面を読み直してください');
  });

  it('参加済とキャンセル。できない遷移は文で断る', async () => {
    const w = await world();
    const attended = await callPage(bookingsPage, 'POST', `/admin/events/bookings?attendance&id=${w.event.id}`, {
      ...w.opts,
      json: { bookingId: w.confirmed.id, status: 'attended' },
    });
    expect(attended.status).toBe(204);
    expect(await row(sql`SELECT status FROM event_bookings WHERE id = ${w.confirmed.id}`)).toEqual({ status: 'attended' });

    const cancelled = await callPage(bookingsPage, 'POST', `/admin/events/bookings?cancel&id=${w.event.id}`, { ...w.opts, json: { bookingId: w.requested.id } });
    expect(cancelled.status).toBe(204);
    expect(await row(sql`SELECT status, cancelled_by FROM event_bookings WHERE id = ${w.requested.id}`)).toEqual({ status: 'cancelled', cancelled_by: 'admin' });

    const invalid = await callPage(bookingsPage, 'POST', `/admin/events/bookings?attendance&id=${w.event.id}`, {
      ...w.opts,
      json: { bookingId: w.requested.id, status: 'no_show' },
    });
    expect(invalid.status).toBe(409);
  });

  it('未ログインの action は /admin/login へ 303', async () => {
    const w = await world();
    const res = await callPage(bookingsPage, 'POST', `/admin/events/bookings?cancel&id=${w.event.id}`, { accountId: w.account.id, json: { bookingId: w.requested.id } });
    expect(res.status).toBe(303);
  });
});
