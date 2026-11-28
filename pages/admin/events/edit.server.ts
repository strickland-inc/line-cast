// /admin/events/edit?id= のサーバー側。イベントの概要・予約枠・公開設定の編集と、イベントの削除。
// 処理は管理 API と同じ関数（src/server/events/booking/admin.ts）を呼ぶ。役割は全員（予約とイベントの対応）。
import type { Context } from 'hono';
import { defineHandler, defineHead, type InferProps } from 'void';
import type { Href } from 'void/routes';
import { z } from 'zod';
import { requirePageStaff } from '../../../src/server/auth/page';
import {
  ensureOk,
  failAction,
  invokeAdminHandler,
  selectedAccountSummary,
  workerBase,
} from '../../../src/server/booking/admin-views';
import { EVENT_ERROR_MESSAGES, eventDraftBody, listEventAccounts, toEventPayload } from '../../../src/server/booking/event-views';
import { createSlots, deleteEvent, deleteSlot, getEvent, listSlots, updateEvent, updateSlot } from '../../../src/server/events/booking/admin';
import type { EventRow, SlotRow } from '../../../src/ui/booking/event-model';

export const head = defineHead(() => ({ title: 'イベントの編集' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const staff = await requirePageStaff(c);
  const id = c.req.query('id') ?? '';
  const account = await selectedAccountSummary(c);
  const empty = { id, account, event: null as EventRow | null, slots: [] as SlotRow[], accounts: [] as Awaited<ReturnType<typeof listEventAccounts>>, base: '', loadError: false, notFound: false };
  if (!id || !account) return empty;
  const call = { query: { account_id: account.id }, params: { id }, staff };
  const [event, slots, accounts] = await Promise.all([
    invokeAdminHandler<EventRow>(c, getEvent, { method: 'GET', pattern: '/events/:id', ...call }),
    invokeAdminHandler<{ items: SlotRow[] }>(c, listSlots, { method: 'GET', pattern: '/events/:id/slots', ...call }),
    listEventAccounts(),
  ]);
  if (event.status === 404) return { ...empty, notFound: true };
  return {
    ...empty,
    event: event.ok ? event.data : null,
    slots: slots.ok ? (slots.data?.items ?? []) : [],
    accounts,
    base: workerBase(c),
    loadError: !event.ok || !slots.ok,
  };
});

/** id と選択中のアカウントを確かめて、管理 API を呼ぶ形にする */
async function target(c: Context) {
  const staff = await requirePageStaff(c);
  const id = c.req.query('id');
  if (!id) failAction(400, 'イベントを指定してください');
  const account = await selectedAccountSummary(c);
  if (!account) failAction(400, EVENT_ERROR_MESSAGES.account_id_required!);
  return { staff, id, account, call: { query: { account_id: account.id }, staff } };
}

const slotInput = z.object({
  starts_at: z.iso.datetime({ error: '開始の日時を入力してください' }),
  ends_at: z.iso.datetime({ error: '終了の日時を入力してください' }),
  capacity: z.union([z.number().int().min(1, { error: '定員は1以上の整数で入力してください' }), z.null()]).optional().default(null),
});

export const actions = {
  save: defineHandler.withValidator({ body: eventDraftBody })(async (c, { body }) => {
    const t = await target(c);
    const result = await invokeAdminHandler(c, updateEvent, {
      method: 'PUT',
      pattern: '/events/:id',
      params: { id: t.id },
      body: toEventPayload(body, t.account.id),
      ...t.call,
    });
    ensureOk(result, EVENT_ERROR_MESSAGES, 'イベントを保存できませんでした');
  }),

  delete: defineHandler(async (c) => {
    const t = await target(c);
    const result = await invokeAdminHandler(c, deleteEvent, { method: 'DELETE', pattern: '/events/:id', params: { id: t.id }, ...t.call });
    ensureOk(result, EVENT_ERROR_MESSAGES, 'イベントを削除できませんでした');
    return c.redirect('/admin/events' as Href, 303);
  }),

  addSlots: defineHandler.withValidator({
    body: z.object({
      slots: z.array(slotInput).min(1, { error: '追加する枠がありません' }).max(500, { error: '一度に追加できる枠は500件までです' }),
    }),
  })(async (c, { body }) => {
    const t = await target(c);
    for (const s of body.slots) {
      if (s.starts_at >= s.ends_at) failAction(422, '開始時刻は終了時刻より前にしてください');
    }
    const result = await invokeAdminHandler(c, createSlots, {
      method: 'POST',
      pattern: '/events/:id/slots',
      params: { id: t.id },
      body: { slots: body.slots },
      ...t.call,
    });
    ensureOk(result, EVENT_ERROR_MESSAGES, '予約枠を追加できませんでした');
  }),

  toggleSlot: defineHandler.withValidator({
    body: z.object({ slotId: z.string().min(1), active: z.boolean() }),
  })(async (c, { body }) => {
    const t = await target(c);
    const result = await invokeAdminHandler(c, updateSlot, {
      method: 'PUT',
      pattern: '/events/:id/slots/:slotId',
      params: { id: t.id, slotId: body.slotId },
      body: { is_active: body.active ? 1 : 0 },
      ...t.call,
    });
    ensureOk(result, EVENT_ERROR_MESSAGES, '予約枠の状態を変えられませんでした');
  }),

  deleteSlot: defineHandler.withValidator({ body: z.object({ slotId: z.string().min(1) }) })(async (c, { body }) => {
    const t = await target(c);
    const result = await invokeAdminHandler(c, deleteSlot, {
      method: 'DELETE',
      pattern: '/events/:id/slots/:slotId',
      params: { id: t.id, slotId: body.slotId },
      ...t.call,
    });
    ensureOk(result, EVENT_ERROR_MESSAGES, '予約枠を削除できませんでした');
  }),
};
