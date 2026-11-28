// /admin/automations/new。オートメーションの作成（owner・admin）。
// 選択中のアカウントで作る。全アカウント共通にするときは画面ではっきり選ぶ
// （line_account_id を送らないと、ルールが全アカウントで動いてしまう）。
import type { Href } from 'void/routes';
import { defineHandler, defineHead, type InferProps } from 'void';
import { readSelectedAccount, readSelectedAccountId } from '../../../src/server/admin-shell';
import { actionError, MANAGER_ROLES, pageContext, pageGuard } from '../../../src/server/analytics/page';
import { createAutomation, updateAutomation } from '../../../src/server/automations';
import { automationFormBody, readAutomationJson } from '../../../src/server/automations/admin-views';

export const head = defineHead(() => ({ title: 'オートメーションの作成' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  await pageContext(c, ...MANAGER_ROLES);
  const account = await readSelectedAccount(c);
  return { accountName: account ? (account.displayName ?? account.name) : null };
});

export const action = defineHandler(
  pageGuard(...MANAGER_ROLES),
  defineHandler.withValidator({ body: automationFormBody })(async (c, { body }) => {
    const { actions, conditions } = readAutomationJson(body);
    const scope = body.scope ?? 'account';
    const accountId = await readSelectedAccountId(c);
    if (scope === 'account' && !accountId) {
      throw actionError(400, 'LINE アカウントがありません。「全アカウント共通」を選ぶか、先にアカウントを登録してください。');
    }
    const row = await createAutomation({
      name: body.name,
      description: body.description?.trim() || null,
      eventType: body.eventType,
      actions,
      conditions,
      priority: body.priority,
      lineAccountId: scope === 'account' ? accountId : null,
    });
    if (body.isActive === false) await updateAutomation(row.id, { isActive: false });
    return c.redirect('/admin/automations?notice=created' as Href, 303);
  }),
);
