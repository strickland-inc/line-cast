// /admin/automations/edit?id=。オートメーションの編集（owner・admin）。
// 名前・説明・イベント・アクション・条件・優先度・有効を変えられる。対象のアカウントは変えない（updateAutomation と同じ）。
import { HTTPException } from 'hono/http-exception';
import { defineHandler, defineHead, type InferProps } from 'void';
import { z } from 'zod';
import { actionError, loadSafely, MANAGER_ROLES, pageContext, pageGuard } from '../../../src/server/analytics/page';
import { listShellAccounts } from '../../../src/server/admin-shell';
import { getAutomationById, updateAutomation } from '../../../src/server/automations';
import {
  automationFormBody,
  automationFormValues,
  readAutomationJson,
  recentAutomationLogs,
} from '../../../src/server/automations/admin-views';

export const head = defineHead(() => ({ title: 'オートメーションの編集' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  await pageContext(c, ...MANAGER_ROLES);
  const id = c.req.query('id') ?? '';
  const row = id ? await getAutomationById(id) : null;
  if (!row) throw new HTTPException(404, { message: 'オートメーションが見つかりません' });
  const accounts = await listShellAccounts();
  const account = row.lineAccountId ? accounts.find((a) => a.id === row.lineAccountId) : null;
  const { data: logs, loadFailed: logsFailed } = await loadSafely(
    'automation-logs',
    () => recentAutomationLogs(row.id),
    [] as Awaited<ReturnType<typeof recentAutomationLogs>>,
  );
  return {
    id: row.id,
    values: automationFormValues(row),
    accountName: row.lineAccountId ? (account ? (account.displayName ?? account.name) : '停止中か削除されたアカウント') : null,
    logs,
    logsFailed,
  };
});

const updateBody = automationFormBody.extend({ id: z.string({ error: 'id is required' }).min(1) });

export const action = defineHandler(
  pageGuard(...MANAGER_ROLES),
  defineHandler.withValidator({ body: updateBody })(async (_c, { body }) => {
    const { actions, conditions } = readAutomationJson(body);
    if (!(await getAutomationById(body.id))) {
      throw actionError(404, 'オートメーションが見つかりません。一覧を読み込み直してください。');
    }
    await updateAutomation(body.id, {
      name: body.name,
      description: body.description?.trim() || null,
      eventType: body.eventType,
      actions,
      conditions,
      priority: body.priority,
      isActive: body.isActive ?? true,
    });
  }),
);
