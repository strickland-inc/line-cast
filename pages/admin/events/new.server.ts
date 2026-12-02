import { defineHandler, defineHead, type InferProps } from 'void';
import type { Href } from 'void/routes';
import { requirePageStaff } from '../../../src/server/auth/page';
import { ensureOk, failAction, invokeAdminHandler, selectedAccountSummary } from '../../../src/server/booking/admin-views';
import { EVENT_ERROR_MESSAGES, eventDraftBody, listActiveEventAccounts, toEventPayload } from '../../../src/server/booking/event-views';
import { createEvent } from '../../../src/server/events/booking/admin';

export const head = defineHead(() => ({ title: '新しいイベント' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  await requirePageStaff(c);
  const account = await selectedAccountSummary(c);
  return { account, accounts: account ? await listActiveEventAccounts() : [] };
});

export const actions = {
  create: defineHandler.withValidator({ body: eventDraftBody })(async (c, { body }) => {
    const staff = await requirePageStaff(c);
    const account = await selectedAccountSummary(c);
    if (!account) failAction(400, EVENT_ERROR_MESSAGES.account_id_required!);
    const result = await invokeAdminHandler<{ id: string }>(c, createEvent, {
      method: 'POST',
      pattern: '/events',
      query: { account_id: account.id },
      body: { ...toEventPayload(body, account.id), is_published: 0 },
      staff,
    });
    const created = ensureOk(result, EVENT_ERROR_MESSAGES, 'イベントを作成できませんでした');
    return c.redirect(`/admin/events/edit?id=${encodeURIComponent(created!.id)}` as Href, 303);
  }),
};
