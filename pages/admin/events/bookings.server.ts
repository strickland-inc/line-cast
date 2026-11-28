// /admin/events/bookings?id=&status= のサーバー側。1つのイベントの予約を状態ごとに読み、承認・拒否・出欠・キャンセルを付ける。
// 処理は管理 API と同じ関数（src/server/events/booking/admin.ts）を呼ぶ。役割は全員（予約とイベントの対応）。
import type { Context } from 'hono';
import { defineHandler, defineHead, type InferProps } from 'void';
import { z } from 'zod';
import { requirePageStaff } from '../../../src/server/auth/page';
import { ensureOk, failAction, invokeAdminHandler, selectedAccountSummary } from '../../../src/server/booking/admin-views';
import { EVENT_ERROR_MESSAGES, listEventAccounts } from '../../../src/server/booking/event-views';
import { cancelBookingByAdmin, decideBooking, getEvent, listBookings, updateBooking } from '../../../src/server/events/booking/admin';
import { BOOKING_STATUS_TABS, type EventBookingRow, type EventRow } from '../../../src/ui/booking/event-model';

export const head = defineHead(() => ({ title: 'イベントの予約' }));

export type Props = InferProps<typeof loader>;

const STATUSES = new Set(BOOKING_STATUS_TABS.map((t) => t.value));

export const loader = defineHandler(async (c) => {
  const staff = await requirePageStaff(c);
  const id = c.req.query('id') ?? '';
  const rawStatus = c.req.query('status') ?? 'requested';
  const status = STATUSES.has(rawStatus as never) ? rawStatus : 'requested';
  const account = await selectedAccountSummary(c);
  const empty = {
    id,
    status,
    account,
    event: null as Pick<EventRow, 'id' | 'name'> | null,
    bookings: [] as EventBookingRow[],
    accountNames: {} as Record<string, string>,
    loadError: false,
    notFound: false,
  };
  if (!id || !account) return empty;
  const call = { query: { account_id: account.id }, params: { id }, staff };
  const [event, bookings, accounts] = await Promise.all([
    invokeAdminHandler<EventRow>(c, getEvent, { method: 'GET', pattern: '/events/:id', ...call }),
    invokeAdminHandler<{ items: EventBookingRow[] }>(c, listBookings, {
      method: 'GET',
      pattern: '/events/:id/bookings',
      ...call,
      query: { account_id: account.id, status: status === 'all' ? undefined : status },
    }),
    listEventAccounts(),
  ]);
  if (event.status === 404) return { ...empty, notFound: true };
  return {
    ...empty,
    event: event.ok && event.data ? { id: event.data.id, name: event.data.name } : null,
    bookings: bookings.ok ? (bookings.data?.items ?? []) : [],
    accountNames: Object.fromEntries(accounts.map((a) => [a.id, `${a.country ? `${a.country} ` : ''}${a.name}`])),
    loadError: !event.ok || !bookings.ok,
  };
});

async function target(c: Context, bookingId: string) {
  const staff = await requirePageStaff(c);
  const id = c.req.query('id');
  if (!id) failAction(400, 'イベントを指定してください');
  const account = await selectedAccountSummary(c);
  if (!account) failAction(400, EVENT_ERROR_MESSAGES.account_id_required!);
  return { query: { account_id: account.id }, params: { id, bookingId }, staff };
}

export const actions = {
  /** 承認待ちの予約を承認・拒否する。拒否の理由は運営の内部メモに残る（友だちへは決まった文が届く） */
  decide: defineHandler.withValidator({
    body: z.object({
      bookingId: z.string().min(1),
      decision: z.enum(['confirm', 'reject']),
      reason: z.string().max(1000, { error: '理由は1000字以内で入力してください' }).optional().default(''),
    }),
  })(async (c, { body }) => {
    const call = await target(c, body.bookingId);
    const result = await invokeAdminHandler(c, decideBooking, {
      method: 'POST',
      pattern: '/events/:id/bookings/:bookingId/decide',
      body: { action: body.decision, reason: body.reason.trim() || undefined },
      ...call,
    });
    ensureOk(result, EVENT_ERROR_MESSAGES, '予約の対応を保存できませんでした');
  }),

  /** 確定した予約に参加済・無断を付ける */
  attendance: defineHandler.withValidator({
    body: z.object({ bookingId: z.string().min(1), status: z.enum(['attended', 'no_show']) }),
  })(async (c, { body }) => {
    const call = await target(c, body.bookingId);
    const result = await invokeAdminHandler(c, updateBooking, {
      method: 'PUT',
      pattern: '/events/:id/bookings/:bookingId',
      body: { status: body.status },
      ...call,
    });
    ensureOk(result, EVENT_ERROR_MESSAGES, '出欠を保存できませんでした');
  }),

  /** 運営側でキャンセルする。友だちへ LINE で知らせる */
  cancel: defineHandler.withValidator({ body: z.object({ bookingId: z.string().min(1) }) })(async (c, { body }) => {
    const call = await target(c, body.bookingId);
    const result = await invokeAdminHandler(c, cancelBookingByAdmin, {
      method: 'POST',
      pattern: '/events/:id/bookings/:bookingId/cancel',
      ...call,
    });
    ensureOk(result, EVENT_ERROR_MESSAGES, '予約をキャンセルできませんでした');
  }),
};
