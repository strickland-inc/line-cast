// /admin/emergency のサーバー側。誤配信や BAN の兆候があるときに、自動で送る仕組みをまとめて止める。
// page action から src/server/platform/emergency.ts の emergencyStop を呼び、種類ごとの止めた数と失敗をそのまま画面へ返す。
// 見るのは全員、実行は owner と admin。対象は全アカウント（既定）か、選択中のアカウントだけ。
import { defineHandler, defineHead, type InferProps } from 'void';
import { z } from 'zod';
import { readSelectedAccount } from '../../../src/server/admin-shell';
import { requirePageStaff } from '../../../src/server/auth/page';
import { failAction } from '../../../src/server/booking/admin-views';
import { runSettingsAction, setSettingsResult } from '../../../src/server/platform/admin-views';
import { EMERGENCY_CATEGORIES, emergencyStop, type EmergencyCategory } from '../../../src/server/platform/emergency';

export const head = defineHead(() => ({ title: '緊急コントロール' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const staff = await requirePageStaff(c);
  const account = await readSelectedAccount(c);
  return {
    selectedAccount: account ? { id: account.id, name: account.displayName || account.name } : null,
    canExecute: staff.role === 'owner' || staff.role === 'admin',
  };
});

const categoryList = z
  .union([z.string(), z.array(z.string())])
  .transform((v) => (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean))
  .pipe(
    z
      .array(z.enum(EMERGENCY_CATEGORIES, { error: '止める種類が正しくありません' }))
      .min(1, { error: '止める種類を1つ以上選んでください' }),
  );

const stopBody = z.object({
  scope: z.enum(['all', 'selected'], { error: '対象を選んでください' }),
  categories: categoryList,
});

export const actions = {
  stop: defineHandler.withValidator({ body: stopBody })(async (c, { body }) => {
    const staff = await requirePageStaff(c, 'owner', 'admin');
    let lineAccountId: string | null = null;
    if (body.scope === 'selected') {
      const account = await readSelectedAccount(c);
      if (!account) failAction(400, 'サイドバーでアカウントを選んでから実行してください');
      lineAccountId = account.id;
    }
    const result = await runSettingsAction(
      () => emergencyStop({ staff, lineAccountId, categories: body.categories as EmergencyCategory[] }),
      {},
      '緊急停止を実行できませんでした',
    );
    setSettingsResult(c, { kind: 'emergency', categories: body.categories, result });
  }),
};
