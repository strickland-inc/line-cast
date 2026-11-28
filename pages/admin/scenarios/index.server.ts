// /admin/scenarios。シナリオ配信の一覧、作成、有効の切り替え、削除。
// 閲覧は全員。作成・変更・削除は owner・admin。
import { defineHandler, defineHead, type InferProps } from 'void';
import type { Href } from 'void/routes';
import { listAdminTags } from '../../../src/server/crm/tag-admin';
import {
  MANAGER_ROLES,
  actionError,
  pageContext,
  readActionBody,
  requireId,
  runAction,
} from '../../../src/server/delivery-admin/page';
import {
  createScenarioFromBody,
  deleteScenario,
  listScenariosWithStepCount,
  requireScenario,
  serializeScenario,
  updateScenarioFromBody,
} from '../../../src/server/scenario-admin';
import { requirePageStaff } from '../../../src/server/auth/page';

export const head = defineHead(() => ({ title: 'シナリオ配信' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const { viewer, accountId, account } = await pageContext(c);
  const [rows, tags] = await Promise.all([listScenariosWithStepCount(accountId ?? undefined), listAdminTags(false)]);
  return {
    viewer,
    accountId,
    account,
    scenarios: rows.map((row) => ({ ...serializeScenario(row), stepCount: row.stepCount })),
    tags: tags.map((t) => ({ id: t.id, name: t.name })),
  };
});

const TRIGGERS = ['friend_add', 'tag_added', 'manual'];
const MODES = ['relative', 'elapsed', 'absolute_time'];

export const actions = {
  /** 作成して詳細へ。選択中のアカウントの line_account_id を入れる */
  create: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    const body = await readActionBody(c);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) actionError(400, 'シナリオ名を入力してください。');
    if (name.length > 100) actionError(400, 'シナリオ名は 100 字以内にしてください。');
    if (!TRIGGERS.includes(String(body.triggerType))) actionError(400, '開始条件を選んでください。');
    if (!MODES.includes(String(body.deliveryMode))) actionError(400, '配信方式を選んでください。');
    if (body.triggerType === 'tag_added' && !body.triggerTagId) actionError(400, 'タグ付与時に始めるときは、タグを選んでください。');
    const { accountId } = await pageContext(c);
    const scenario = await runAction(() =>
      createScenarioFromBody({
        name,
        description: typeof body.description === 'string' && body.description.trim() ? body.description.trim() : null,
        triggerType: body.triggerType,
        triggerTagId: body.triggerType === 'tag_added' ? body.triggerTagId : null,
        deliveryMode: body.deliveryMode,
        isActive: true,
        lineAccountId: accountId,
      }),
    );
    return c.redirect(`/admin/scenarios/detail?id=${encodeURIComponent(scenario.id)}` as Href, 303);
  }),

  toggle: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    const body = await readActionBody(c);
    const id = requireId(body);
    await runAction(() => requireScenario(id));
    await runAction(() => updateScenarioFromBody(id, { isActive: body.isActive === true }));
  }),

  delete: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    const id = requireId(await readActionBody(c));
    await deleteScenario(id);
  }),
};
