// /admin/pools のサーバー側。友だち追加の流入を複数アカウントへ振り分けるプール。全アカウント共通の画面。
// 見るのは全員、作成・削除・所属の追加と外す・一時停止は owner と admin。
// 処理は src/server/acquisition/traffic-pools.ts（/api/traffic-pools と同じ関数）。
import { defineHandler, defineHead, type InferProps } from 'void';
import { z } from 'zod';
import {
  addPoolAccount,
  createTrafficPool,
  deleteTrafficPool,
  listPoolAccounts,
  listTrafficPools,
  removePoolAccount,
  setPoolAccountActive,
  TRAFFIC_POOL_NOT_FOUND,
} from '../../../src/server/acquisition/traffic-pools';
import { listLineAccountRows } from '../../../src/server/accounts';
import { requirePageStaff } from '../../../src/server/auth/page';
import { failAction, workerBase } from '../../../src/server/booking/admin-views';
import { runSettingsAction } from '../../../src/server/platform/admin-views';

export const head = defineHead(() => ({ title: 'プール管理' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const staff = await requirePageStaff(c);
  const [pools, accounts] = await Promise.all([listTrafficPools(), listLineAccountRows()]);
  // main を先頭に固定し、あとは名前順
  pools.sort((a, b) => (a.slug === 'main' ? -1 : b.slug === 'main' ? 1 : a.name.localeCompare(b.name, 'ja')));
  const withAccounts = await Promise.all(
    pools.map(async (pool) => ({
      id: pool.id,
      slug: pool.slug,
      name: pool.name,
      isMain: pool.slug === 'main',
      isActive: pool.isActive === 1,
      activeAccountName: pool.accountName,
      accounts: (await listPoolAccounts(pool.id)).map((a) => ({
        id: a.id,
        lineAccountId: a.lineAccountId,
        accountName: a.accountName,
        isActive: a.isActive,
      })),
    })),
  );
  return {
    pools: withAccounts,
    accounts: accounts.map((a) => ({ id: a.id, name: a.name, isActive: a.isActive === 1 })),
    base: workerBase(c),
    canEdit: staff.role === 'owner' || staff.role === 'admin',
  };
});

const MESSAGES: Record<string, string> = {
  [TRAFFIC_POOL_NOT_FOUND]: 'プールが見つかりません。画面を読み直してください',
  'activeAccountId not found': '選んだアカウントが見つかりません',
  'lineAccountId not found': '選んだアカウントが見つかりません',
  'main pool cannot be deleted': '既定のプール（main）は削除できません',
  'Account already in this pool': 'このアカウントはすでにプールに入っています',
};

const id = (label: string) => z.string().min(1, { error: `${label}を指定してください` });
const flag = z
  .union([z.boolean(), z.literal('1'), z.literal('0'), z.literal('true'), z.literal('false')])
  .transform((v) => v === true || v === '1' || v === 'true');

const createBody = z.object({
  slug: z
    .string()
    .trim()
    .min(1, { error: 'スラッグを入力してください' })
    .max(64, { error: 'スラッグは64字以内で入力してください' })
    .regex(/^$|^[a-z0-9][a-z0-9_-]*$/, { error: 'スラッグは半角の小文字・数字・「-」「_」で入力してください（先頭は小文字か数字）' }),
  name: z.string().trim().min(1, { error: '表示名を入力してください' }).max(100, { error: '表示名は100字以内で入力してください' }),
  activeAccountId: z.string().min(1, { error: '最初の所属アカウントを選んでください' }),
});

async function requireEditor(c: Parameters<typeof requirePageStaff>[0]) {
  return requirePageStaff(c, 'owner', 'admin');
}

export const actions = {
  create: defineHandler.withValidator({ body: createBody })(async (c, { body }) => {
    await requireEditor(c);
    await runSettingsAction(() => createTrafficPool(body), MESSAGES, 'プールを作成できませんでした');
  }),

  delete: defineHandler.withValidator({ body: z.object({ id: id('プール') }) })(async (c, { body }) => {
    await requireEditor(c);
    await runSettingsAction(() => deleteTrafficPool(body.id), MESSAGES, 'プールを削除できませんでした');
  }),

  addAccount: defineHandler.withValidator({
    body: z.object({ poolId: id('プール'), lineAccountId: z.string().min(1, { error: '追加するアカウントを選んでください' }) }),
  })(async (c, { body }) => {
    await requireEditor(c);
    await runSettingsAction(() => addPoolAccount(body.poolId, body.lineAccountId), MESSAGES, 'アカウントを追加できませんでした');
  }),

  removeAccount: defineHandler.withValidator({ body: z.object({ poolId: id('プール'), poolAccountId: id('アカウント') }) })(
    async (c, { body }) => {
      await requireEditor(c);
      const removed = await runSettingsAction(() => removePoolAccount(body.poolId, body.poolAccountId), MESSAGES, 'アカウントを外せませんでした');
      if (!removed) failAction(404, 'そのアカウントはこのプールに入っていません。画面を読み直してください');
    },
  ),

  setAccountActive: defineHandler.withValidator({
    body: z.object({ poolId: id('プール'), poolAccountId: id('アカウント'), isActive: flag }),
  })(async (c, { body }) => {
    await requireEditor(c);
    const row = await runSettingsAction(
      () => setPoolAccountActive(body.poolId, body.poolAccountId, body.isActive),
      MESSAGES,
      '状態を変えられませんでした',
    );
    if (!row) failAction(404, 'そのアカウントはこのプールに入っていません。画面を読み直してください');
  }),
};
