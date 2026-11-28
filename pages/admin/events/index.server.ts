// /admin/events のサーバー側。選択中のアカウントのイベントの一覧（横断のイベントも含む）。役割は全員。
import { defineHandler, defineHead, type InferProps } from 'void';
import { requirePageStaff } from '../../../src/server/auth/page';
import { invokeAdminHandler, selectedAccountSummary } from '../../../src/server/booking/admin-views';
import { listEvents } from '../../../src/server/events/booking/admin';
import type { EventListItem } from '../../../src/ui/booking/event-model';

export const head = defineHead(() => ({ title: 'イベント予約' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const staff = await requirePageStaff(c);
  const account = await selectedAccountSummary(c);
  if (!account) return { account: null, events: [] as EventListItem[], loadError: false };
  const result = await invokeAdminHandler<{ items: EventListItem[] }>(c, listEvents, {
    method: 'GET',
    pattern: '/events',
    query: { account_id: account.id },
    staff,
  });
  return { account, events: result.ok ? (result.data?.items ?? []) : [], loadError: !result.ok };
});
