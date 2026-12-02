import { defineHandler, defineHead, type InferProps } from 'void';
import { z } from 'zod';
import { loadSafely, MANAGER_ROLES, pageGuard, translateErrors } from '../../../src/server/analytics/page';
import { requirePageStaff } from '../../../src/server/auth/page';
import { setSettingsResult } from '../../../src/server/platform/admin-views';
import {
  createIncomingWebhook,
  createOutgoingWebhook,
  deleteIncomingWebhook,
  deleteOutgoingWebhook,
  MIN_SECRET_LENGTH,
  updateIncomingWebhook,
  updateOutgoingWebhook,
} from '../../../src/server/webhooks';
import {
  EMPTY_WEBHOOK_VIEW,
  incomingReceiveUrl,
  loadWebhookAdminView,
  parseEventTypeList,
  WEBHOOK_MESSAGES,
} from '../../../src/server/webhooks/admin-views';

export const head = defineHead(() => ({ title: 'Webhook' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  await requirePageStaff(c, ...MANAGER_ROLES);
  const origin = new URL(c.req.url).origin;
  const { data, loadFailed } = await loadSafely('webhooks', () => loadWebhookAdminView(origin), EMPTY_WEBHOOK_VIEW);
  return {
    ...data,
    loadFailed,
    tab: c.req.query('tab') === 'outgoing' ? ('outgoing' as const) : ('incoming' as const),
  };
});

const kind = z.enum(['incoming', 'outgoing'], { error: 'Webhook の種類を選んでください' });
const id = z.string({ error: 'Webhook を指定してください' }).min(1, { error: 'Webhook を指定してください' });
const name = z
  .string({ error: '名前を入力してください' })
  .trim()
  .min(1, { error: '名前を入力してください' })
  .max(100, { error: '名前は100文字以内で入力してください' });
const secret = z
  .string({ error: 'シークレットを入力してください' })
  .min(MIN_SECRET_LENGTH, { error: `シークレットは${MIN_SECRET_LENGTH}文字以上で入力してください` })
  .max(512, { error: 'シークレットは512文字以内で入力してください' })
  .refine((value) => value === value.trim(), { error: 'シークレットの前後に空白があります。取り除いてください' });
const flag = z
  .union([z.boolean(), z.literal('1'), z.literal('0'), z.literal('true'), z.literal('false')])
  .transform((v) => v === true || v === '1' || v === 'true');

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

const url = z
  .string({ error: 'URL を入力してください' })
  .trim()
  .min(1, { error: 'URL を入力してください' })
  .max(2000, { error: 'URL は2000文字以内で入力してください' })
  .refine(isHttpsUrl, { error: 'URL は https:// で始まる完全な URL で入力してください' });

const createBody = z.discriminatedUnion(
  'kind',
  [
    z.object({
      kind: z.literal('incoming'),
      name,
      sourceType: z.string().trim().max(50, { error: 'ソースタイプは50文字以内で入力してください' }).optional(),
      secret,
    }),
    z.object({
      kind: z.literal('outgoing'),
      name,
      url,
      eventTypes: z
        .string({ error: 'イベントタイプを入力してください（すべては *）' })
        .refine((v) => parseEventTypeList(v).length > 0, { error: 'イベントタイプを入力してください（すべては *）' }),
      secret,
    }),
  ],
  { error: 'Webhook の種類を選んでください' },
);

export const actions = {
  create: defineHandler(
    pageGuard(...MANAGER_ROLES),
    defineHandler.withValidator({ body: createBody })(async (c, { body }) => {
      const origin = new URL(c.req.url).origin;
      if (body.kind === 'incoming') {
        const row = await translateErrors(
          () => createIncomingWebhook({ name: body.name, sourceType: body.sourceType || undefined, secret: body.secret }),
          WEBHOOK_MESSAGES,
        );
        setSettingsResult(c, {
          kind: 'webhookSecret',
          webhookKind: 'incoming',
          name: row.name,
          secret: row.secret,
          receiveUrl: incomingReceiveUrl(origin, row.id),
        });
        return;
      }
      const row = await translateErrors(
        () => createOutgoingWebhook({ name: body.name, url: body.url, eventTypes: parseEventTypeList(body.eventTypes), secret: body.secret }),
        WEBHOOK_MESSAGES,
      );
      setSettingsResult(c, { kind: 'webhookSecret', webhookKind: 'outgoing', name: row.name, secret: row.secret, receiveUrl: null });
    }),
  ),

  setActive: defineHandler(
    pageGuard(...MANAGER_ROLES),
    defineHandler.withValidator({ body: z.object({ kind, id, isActive: flag }) })(async (_c, { body }) => {
      await translateErrors(async () => {
        if (body.kind === 'incoming') await updateIncomingWebhook(body.id, { isActive: body.isActive });
        else await updateOutgoingWebhook(body.id, { isActive: body.isActive });
      }, WEBHOOK_MESSAGES);
    }),
  ),

  setSecret: defineHandler(
    pageGuard(...MANAGER_ROLES),
    defineHandler.withValidator({ body: z.object({ kind, id, secret, activate: flag.optional() }) })(async (c, { body }) => {
      const patch = body.activate ? { secret: body.secret, isActive: true } : { secret: body.secret };
      const result = await translateErrors(async () => {
        const updated = body.kind === 'incoming' ? await updateIncomingWebhook(body.id, patch) : await updateOutgoingWebhook(body.id, patch);
        return { name: updated.name };
      }, WEBHOOK_MESSAGES);
      setSettingsResult(c, {
        kind: 'webhookSecret',
        webhookKind: body.kind,
        name: result.name,
        secret: body.secret,
        receiveUrl: body.kind === 'incoming' ? incomingReceiveUrl(new URL(c.req.url).origin, body.id) : null,
      });
    }),
  ),

  delete: defineHandler(
    pageGuard(...MANAGER_ROLES),
    defineHandler.withValidator({ body: z.object({ kind, id }) })(async (_c, { body }) => {
      await translateErrors(
        () => (body.kind === 'incoming' ? deleteIncomingWebhook(body.id) : deleteOutgoingWebhook(body.id)),
        WEBHOOK_MESSAGES,
      );
    }),
  ),
};
