import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { defer, defineHandler, defineHead, type InferProps } from 'void';
import { z } from 'zod';
import { readSelectedAccountId } from '../../../src/server/admin-shell';
import {
  createLineAccount,
  deleteLineAccount,
  detectFollowerImportCapability,
  FollowerImportUnavailableError,
  getUrlSetting,
  LINK_BASE_URL_KEY,
  patchLineAccount,
  processFollowerImportStep,
  putLineAccount,
  requireLineAccount,
  saveTestRecipients,
  setUrlSetting,
  startFollowerImport,
  TRACKED_LINK_BASE_URL_KEY,
  updateLineAccountOrder,
  type UpdateLineAccountInput,
} from '../../../src/server/accounts';
import { fetchBotProfiles, listAccountsForAdmin, searchRecipientCandidates } from '../../../src/server/accounts/admin-views';
import { requirePageStaff } from '../../../src/server/auth/page';
import type { AuthenticatedStaff } from '../../../src/server/auth/types';
import { failAction, workerBase } from '../../../src/server/booking/admin-views';
import { LineClient } from '../../../src/server/line';
import { friends } from '@schema';
import { and, db, eq, inArray } from 'void/db';

export const head = defineHead(() => ({ title: 'LINE アカウント' }));

export const ACCOUNTS_RESULT_KEY = 'accountsResult';

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const staff = await requirePageStaff(c, 'owner', 'admin');
  const [accounts, selectedAccountId, linkBaseUrl, trackedLinkBaseUrl] = await Promise.all([
    listAccountsForAdmin().catch((error: unknown) => {
      console.error('[admin/accounts] failed to load accounts', error);
      return null;
    }),
    readSelectedAccountId(c),
    getUrlSetting(LINK_BASE_URL_KEY),
    getUrlSetting(TRACKED_LINK_BASE_URL_KEY),
  ]);
  return {
    accounts: accounts ?? [],
    loadError: accounts === null,
    selectedAccountId,
    linkBaseUrl: linkBaseUrl ?? '',
    trackedLinkBaseUrl: trackedLinkBaseUrl ?? '',
    base: workerBase(c),
    profiles: defer(() => fetchBotProfiles()),
    canManageAccounts: staff.role === 'owner',
    canChangeCredentials: staff.role === 'owner',
  };
});

const TABLE_LABELS: Record<string, string> = {
  friends: '友だち',
  bookings: '予約',
  event_bookings: 'イベントの予約',
  events: 'イベント',
  menus: '予約メニュー',
  staff: '予約スタッフ',
  affiliate_links: 'アフィリエイトのリンク',
  affiliate_offers: 'アフィリエイトの案件',
  webinars: 'ウェビナー',
  traffic_pools: '付け替え先の無いプール',
};

export function accountErrorText(message: string, fallback: string): string {
  if (/loginChannelSecret must be provided/.test(message)) return 'LINE Login の Channel Secret も入力してください。Channel ID と組で設定します';
  if (/loginChannelId must be provided/.test(message)) return 'LINE Login の Channel ID も入力してください。Channel Secret と組で設定します';
  if (/^loginChannelId .* already assigned/.test(message)) return 'この LINE Login の Channel ID は、別のアカウントで使われています';
  if (/^liffId .* already assigned/.test(message)) return 'この LIFF ID は、別のアカウントで使われています';
  if (/channelId already registered/.test(message)) return 'この Channel ID は登録済みです';
  if (/not found/i.test(message)) return 'アカウントが見つかりません。画面を読み込み直してください';
  if (/must start with https:\/\//.test(message)) return 'https:// で始まる URL を入力してください';
  if (/^このアカウントは他のデータから参照されているため/.test(message)) {
    return message.replace(/([a-z_]+) (\d+)件/g, (_, table: string, n: string) => `${TABLE_LABELS[table] ?? table} ${n}件`);
  }
  if (/[ぁ-んァ-ン一-龥]/.test(message)) return message;
  return fallback;
}

async function run<T>(fn: () => Promise<T>, fallback: string): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof HTTPException && !error.res) failAction(error.status, accountErrorText(error.message, fallback));
    throw error;
  }
}

function setResult(c: Context, value: unknown): void {
  const shared = (c.get('shared' as never) as Record<string, unknown> | undefined) ?? {};
  c.set('shared' as never, { ...shared, [ACCOUNTS_RESULT_KEY]: value } as never);
}

async function manager(c: Context): Promise<AuthenticatedStaff> {
  return requirePageStaff(c, 'owner', 'admin');
}

const required = (label: string, max = 255) =>
  z
    .string({ error: `${label}を入力してください` })
    .trim()
    .min(1, { error: `${label}を入力してください` })
    .max(max, { error: `${label}は${max}字以内で入力してください` });
const optionalText = (label: string, max = 255) =>
  z.string().trim().max(max, { error: `${label}は${max}字以内で入力してください` }).optional();
const optionalUrl = z
  .string()
  .trim()
  .refine((v) => v === '' || /^https?:\/\/\S+$/.test(v), { error: 'http:// か https:// で始まる URL を入力してください' })
  .optional();
const flag = z
  .union([z.boolean(), z.literal('1'), z.literal('0'), z.literal('true'), z.literal('false')])
  .transform((v) => v === true || v === '1' || v === 'true');

const createBody = z.object({
  name: required('アカウント名', 100),
  channelId: required('Channel ID', 64),
  channelAccessToken: required('Channel Access Token', 1000),
  channelSecret: required('Channel Secret', 255),
  loginChannelId: optionalText('LINE Login の Channel ID', 64),
  loginChannelSecret: optionalText('LINE Login の Channel Secret'),
  liffId: optionalText('LIFF ID', 100),
  ogSiteName: optionalText('サイト名', 100),
  ogDefaultDescription: optionalText('説明文', 200),
  ogDefaultImageUrl: optionalUrl,
});

const updateBody = z.object({
  id: z.string().min(1),
  name: required('アカウント名', 100).optional(),
  channelAccessToken: z.string().trim().max(1000).optional(),
  channelSecret: z.string().trim().max(255).optional(),
  loginChannelId: optionalText('LINE Login の Channel ID', 64),
  loginChannelSecret: optionalText('LINE Login の Channel Secret'),
  liffId: optionalText('LIFF ID', 100),
  ogSiteName: optionalText('サイト名', 100),
  ogDefaultDescription: optionalText('説明文', 200),
  ogDefaultImageUrl: optionalUrl,
});

const idBody = z.object({ id: z.string().min(1) });
const accountBody = z.object({ accountId: z.string().min(1) });

function clearable(value: string | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  return value === '' ? null : value;
}

export const actions = {
  create: defineHandler.withValidator({ body: createBody })(async (c, { body }) => {
    await requirePageStaff(c, 'owner');
    const account = await run(
      () =>
        createLineAccount({
          name: body.name,
          channelId: body.channelId,
          channelAccessToken: body.channelAccessToken,
          channelSecret: body.channelSecret,
          loginChannelId: body.loginChannelId || null,
          loginChannelSecret: body.loginChannelSecret || null,
          liffId: body.liffId || null,
          ogSiteName: body.ogSiteName || null,
          ogDefaultDescription: body.ogDefaultDescription || null,
          ogDefaultImageUrl: body.ogDefaultImageUrl || null,
        }),
      'アカウントを登録できませんでした',
    );
    setResult(c, { kind: 'created', id: account.id, name: account.name, liffId: account.liffId });
  }),

  update: defineHandler.withValidator({ body: updateBody })(async (c, { body }) => {
    const staff = await manager(c);
    const changesCredentials = Boolean(body.channelAccessToken) || Boolean(body.channelSecret);
    if (changesCredentials && staff.role !== 'owner') failAction(403, 'トークンと Secret の変更はオーナーだけができます');
    const loginChannelId = clearable(body.loginChannelId);
    const input: UpdateLineAccountInput = {
      name: body.name,
      loginChannelId,
      loginChannelSecret: loginChannelId === null ? null : body.loginChannelSecret || undefined,
      liffId: clearable(body.liffId),
      ogSiteName: clearable(body.ogSiteName),
      ogDefaultDescription: clearable(body.ogDefaultDescription),
      ogDefaultImageUrl: clearable(body.ogDefaultImageUrl),
    };
    if (changesCredentials) {
      await run(
        () =>
          putLineAccount(body.id, {
            ...input,
            channelAccessToken: body.channelAccessToken || undefined,
            channelSecret: body.channelSecret || undefined,
          }),
        'アカウントを保存できませんでした',
      );
    } else {
      await run(() => patchLineAccount(body.id, input), 'アカウントを保存できませんでした');
    }
  }),

  setActive: defineHandler.withValidator({ body: z.object({ id: z.string().min(1), isActive: flag }) })(async (c, { body }) => {
    await manager(c);
    await run(() => patchLineAccount(body.id, { isActive: body.isActive }), '状態を変えられませんでした');
  }),

  settings: defineHandler.withValidator({
    body: z.object({ id: z.string().min(1), country: optionalText('国・地域', 64), role: optionalText('役割', 64) }),
  })(async (c, { body }) => {
    await manager(c);
    await run(
      () => patchLineAccount(body.id, { country: body.country ?? '', role: body.role ?? '' }),
      '設定を保存できませんでした',
    );
  }),

  delete: defineHandler.withValidator({ body: idBody })(async (c, { body }) => {
    await requirePageStaff(c, 'owner');
    await run(() => deleteLineAccount(body.id), 'アカウントを削除できませんでした');
  }),

  order: defineHandler.withValidator({
    body: z.object({ ids: z.array(z.string().min(1), { error: '並び順を送ってください' }).min(1, { error: '並び順を送ってください' }) }),
  })(async (c, { body }) => {
    await manager(c);
    await run(() => updateLineAccountOrder(body.ids.map((id, displayOrder) => ({ id, displayOrder }))), '並び順を保存できませんでした');
  }),

  linkBaseUrl: defineHandler.withValidator({ body: z.object({ value: z.string().max(2048).optional() }) })(async (c, { body }) => {
    await manager(c);
    await run(() => setUrlSetting(LINK_BASE_URL_KEY, body.value ?? ''), 'ドメインを保存できませんでした');
  }),

  trackedLinkBaseUrl: defineHandler.withValidator({ body: z.object({ value: z.string().max(2048).optional() }) })(async (c, { body }) => {
    await manager(c);
    await run(() => setUrlSetting(TRACKED_LINK_BASE_URL_KEY, body.value ?? ''), 'ドメインを保存できませんでした');
  }),

  searchRecipients: defineHandler.withValidator({ body: z.object({ accountId: z.string().min(1), q: z.string().max(100) }) })(
    async (c, { body }) => {
      await manager(c);
      setResult(c, { kind: 'candidates', accountId: body.accountId, items: await searchRecipientCandidates(body.accountId, body.q) });
    },
  ),

  saveRecipients: defineHandler.withValidator({
    body: z.object({ accountId: z.string().min(1), friendIds: z.array(z.string().min(1)).max(50, { error: 'テスト送信先は50人までです' }) }),
  })(async (c, { body }) => {
    await manager(c);
    await run(() => requireLineAccount(body.accountId), 'テスト送信先を保存できませんでした');
    const ids = [...new Set(body.friendIds)];
    if (ids.length > 0) {
      const found = await db
        .select({ id: friends.id })
        .from(friends)
        .where(and(eq(friends.lineAccountId, body.accountId), inArray(friends.id, ids)));
      if (found.length !== ids.length) failAction(400, 'このアカウントの友だちだけをテスト送信先にできます');
    }
    await saveTestRecipients(body.accountId, ids);
  }),

  importDetect: defineHandler.withValidator({ body: accountBody })(async (c, { body }) => {
    await manager(c);
    const account = await run(() => requireLineAccount(body.accountId), '利用可否を確認できませんでした');
    try {
      setResult(c, { kind: 'import', accountId: account.id, state: await detectFollowerImportCapability(new LineClient(account.channelAccessToken), account.id), busy: false });
    } catch (error) {
      console.error('follower import capability detection error:', error instanceof Error ? error.message : error);
      failAction(502, '利用可否の確認に失敗しました');
    }
  }),

  importStart: defineHandler.withValidator({ body: accountBody })(async (c, { body }) => {
    await manager(c);
    const account = await run(() => requireLineAccount(body.accountId), '移行を開始できませんでした');
    try {
      setResult(c, { kind: 'import', accountId: account.id, state: await startFollowerImport(account.id), busy: false });
    } catch (error) {
      if (error instanceof FollowerImportUnavailableError) failAction(409, 'このアカウントでは既存友だち取得を利用できません');
      throw error;
    }
  }),

  importStep: defineHandler.withValidator({ body: accountBody })(async (c, { body }) => {
    await manager(c);
    const account = await run(() => requireLineAccount(body.accountId), '移行を進められませんでした');
    const result = await processFollowerImportStep(new LineClient(account.channelAccessToken), account.id);
    setResult(c, { kind: 'import', accountId: account.id, state: result.state, busy: result.busy });
  }),
};
