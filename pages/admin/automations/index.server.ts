// /admin/automations。選択中のアカウントのルールと全アカウント共通のルールの一覧、有効と無効の切替、削除。
// 作成・変更・削除は owner・admin だけ。staff には操作を出さず、action でも拒む。
import { defineHandler, defineHead, type InferProps } from 'void';
import { z } from 'zod';
import { readSelectedAccount } from '../../../src/server/admin-shell';
import { actionError, loadSafely, MANAGER_ROLES, pageContext, pageGuard } from '../../../src/server/analytics/page';
import { deleteAutomation, getAutomationById, updateAutomation } from '../../../src/server/automations';
import { listAutomationsForPage, type AutomationListItem } from '../../../src/server/automations/admin-views';

export const head = defineHead(() => ({ title: 'オートメーション' }));

export type Props = InferProps<typeof loader>;

const NOTICES = { created: 'オートメーションを作成しました。', updated: 'オートメーションを保存しました。' } as const;

export const loader = defineHandler(async (c) => {
  const { accountId, canManage } = await pageContext(c);
  const account = await readSelectedAccount(c);
  const { data, loadFailed } = await loadSafely('automations', () => listAutomationsForPage(accountId), [] as AutomationListItem[]);
  const noticeKey = c.req.query('notice');
  return {
    automations: data,
    loadFailed,
    canManage,
    accountName: account ? (account.displayName ?? account.name) : null,
    notice: noticeKey && noticeKey in NOTICES ? NOTICES[noticeKey as keyof typeof NOTICES] : null,
  };
});

const idBody = { id: z.string({ error: 'id is required' }).min(1, { error: 'id is required' }) };
const toggleBody = z.object({ ...idBody, isActive: z.boolean({ error: 'isActive must be a boolean' }) });
const deleteBody = z.object(idBody);

async function requireAutomation(id: string) {
  const row = await getAutomationById(id);
  if (!row) throw actionError(404, 'オートメーションが見つかりません。一覧を読み込み直してください。');
  return row;
}

export const actions = {
  toggle: defineHandler(
    pageGuard(...MANAGER_ROLES),
    defineHandler.withValidator({ body: toggleBody })(async (_c, { body }) => {
      await requireAutomation(body.id);
      await updateAutomation(body.id, { isActive: body.isActive });
    }),
  ),
  delete: defineHandler(
    pageGuard(...MANAGER_ROLES),
    defineHandler.withValidator({ body: deleteBody })(async (_c, { body }) => {
      await requireAutomation(body.id);
      await deleteAutomation(body.id);
    }),
  ),
};
