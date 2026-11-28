// /admin/booking/bookings のサーバー側。選択中のアカウントのサロン予約（500 件まで）と、状態の変更。
// 一覧と変更は管理 API と同じ関数（listRequests・patchRequest）を呼ぶ。役割は全員（予約の対応）。
// 絞り込み（期間・状態・並び順）は URL の query に置き、ここで分ける。
import { defineHandler, defineHead, type InferProps } from 'void';
import { z } from 'zod';
import { requirePageStaff } from '../../../src/server/auth/page';
import { ensureOk, invokeAdminHandler, selectedAccountSummary, workerBase } from '../../../src/server/booking/admin-views';
import { listRequests, patchRequest } from '../../../src/server/booking/salon-admin';
import { buildBookingView, readPeriod, readSort, readStatus, type BookingRow } from '../../../src/ui/booking/booking-view';

export const head = defineHead(() => ({ title: '予約管理' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const staff = await requirePageStaff(c);
  const filters = {
    period: readPeriod(c.req.query('period')),
    status: readStatus(c.req.query('status')),
    sort: readSort(c.req.query('sort')),
  };
  const account = await selectedAccountSummary(c);
  if (!account) return { account: null, filters, view: null, formUrl: null, loadError: false, now: new Date().toISOString() };
  const result = await invokeAdminHandler<{ requests: BookingRow[] }>(c, listRequests, {
    method: 'GET',
    pattern: '/requests',
    query: { account_id: account.id, status: 'all' },
    staff,
  });
  const now = new Date();
  let formUrl: string | null = null;
  if (account.liffId) {
    const url = new URL('/o', workerBase(c));
    url.searchParams.set('liffId', account.liffId);
    url.searchParams.set('page', 'salon-book');
    formUrl = url.toString();
  }
  return {
    account,
    filters,
    view: result.ok ? buildBookingView(result.data?.requests ?? [], filters, now) : null,
    formUrl,
    loadError: !result.ok,
    now: now.toISOString(),
  };
});

const PATCH_ERRORS: Record<string, string> = {
  not_found: 'この予約は見つかりません。一覧を読み込み直してください',
  invalid_transition: 'この予約は、今の状態からその操作ができません。一覧を読み込み直してください',
  concurrent_update: 'ほかの人が同時にこの予約を変更しました。一覧を読み込み直してください',
  account_forbidden: 'このアカウントは操作できません',
  missing_account_id: 'サイドバーでアカウントを選択してください',
};

export const actions = {
  decide: defineHandler.withValidator({
    body: z.object({
      id: z.string().min(1),
      action: z.enum(['approve', 'reject', 'cancel', 'no_show', 'complete'], { error: '操作を選んでください' }),
    }),
  })(async (c, { body }) => {
    const staff = await requirePageStaff(c);
    const account = await selectedAccountSummary(c);
    if (!account) return ensureOk({ ok: false, status: 400, data: null, error: 'missing_account_id' }, PATCH_ERRORS, '');
    const result = await invokeAdminHandler(c, patchRequest, {
      method: 'PATCH',
      pattern: '/requests/:id',
      params: { id: body.id },
      query: { account_id: account.id },
      body: { action: body.action },
      staff,
    });
    ensureOk(result, PATCH_ERRORS, '予約の状態を変更できませんでした');
  }),
};
