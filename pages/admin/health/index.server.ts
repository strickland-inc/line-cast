import { defineHandler, defineHead, type InferProps } from 'void';
import { z } from 'zod';
import { listLineAccountRows } from '../../../src/server/accounts';
import { requirePageStaff } from '../../../src/server/auth/page';
import { getAccountHealth, listMigrations, migrateAccount, type MigrationView } from '../../../src/server/platform/health';
import { runSettingsAction, setSettingsResult } from '../../../src/server/platform/admin-views';

export const head = defineHead(() => ({ title: 'BAN 検知' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const staff = await requirePageStaff(c);
  const rows = await listLineAccountRows();
  try {
    const [health, migrations] = await Promise.all([Promise.all(rows.map((row) => getAccountHealth(row.id))), listMigrations()]);
    return {
      accounts: rows.map((row, i) => ({
        id: row.id,
        name: row.name,
        channelId: row.channelId,
        isActive: row.isActive === 1,
        riskLevel: health[i]!.riskLevel,
        logs: health[i]!.logs,
      })),
      migrations,
      canMigrate: staff.role === 'owner' || staff.role === 'admin',
      loadError: false,
    };
  } catch (error) {
    console.error('[admin/health] load failed', error);
    return {
      accounts: rows.map((row) => ({ id: row.id, name: row.name, channelId: row.channelId, isActive: row.isActive === 1, riskLevel: 'normal', logs: [] as Awaited<ReturnType<typeof getAccountHealth>>['logs'] })),
      migrations: [] as MigrationView[],
      canMigrate: false,
      loadError: true,
    };
  }
});

const MESSAGES: Record<string, string> = {
  'toAccountId must be different from the source account': '移行先には、移行元と別のアカウントを選んでください',
  'Account not found': '移行元のアカウントが見つかりません',
  'toAccountId must be an active LINE account': '移行先には、有効でトークンが設定されたアカウントを選んでください',
};

export const actions = {
  migrate: defineHandler.withValidator({
    body: z.object({
      fromAccountId: z.string().min(1, { error: '移行元のアカウントを指定してください' }),
      toAccountId: z.string().min(1, { error: '移行先のアカウントを選んでください' }),
    }),
  })(async (c, { body }) => {
    await requirePageStaff(c, 'owner', 'admin');
    const result = await runSettingsAction(() => migrateAccount(body.fromAccountId, body.toAccountId), MESSAGES, '移行を開始できませんでした');
    setSettingsResult(c, { kind: 'migration', migration: result });
  }),
};
