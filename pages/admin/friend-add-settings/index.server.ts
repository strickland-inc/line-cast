// /admin/friend-add-settings。アカウントごとに、友だち追加の瞬間に動く friend_add シナリオを並べ、切り替える。
// 全アカウントを並べる画面なので、選択中のアカウントでは絞らない。
// 閲覧は全員。切り替えと作成は owner・admin（シナリオの変更）。
import { defineHandler, defineHead, type InferProps } from 'void';
import type { Href } from 'void/routes';
import { listLineAccountRows } from '../../../src/server/accounts/line-accounts';
import { requirePageStaff } from '../../../src/server/auth/page';
import { MANAGER_ROLES, actionError, pageContext, readActionBody, requireId, runAction } from '../../../src/server/delivery-admin/page';
import {
  createScenarioFromBody,
  listScenariosWithStepCount,
  requireScenario,
  serializeScenario,
  updateScenarioFromBody,
} from '../../../src/server/scenario-admin';

export const head = defineHead(() => ({ title: '友だち追加時設定' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const { viewer } = await pageContext(c);
  const [accounts, rows] = await Promise.all([listLineAccountRows(), listScenariosWithStepCount()]);
  const scenarios = rows
    .filter((r) => r.triggerType === 'friend_add')
    .map((r) => ({ ...serializeScenario(r), stepCount: r.stepCount }));
  const accountIds = new Set(accounts.map((a) => a.id));
  const common = scenarios.filter((s) => s.lineAccountId === null);
  return {
    viewer,
    accounts: accounts.map((a) => {
      const own = scenarios.filter((s) => s.lineAccountId === a.id);
      const list = [...own, ...common];
      return {
        id: a.id,
        name: a.name,
        channelId: a.channelId,
        isActive: Boolean(a.isActive),
        activeCount: list.filter((s) => s.isActive).length,
        scenarios: list,
      };
    }),
    orphans: scenarios.filter((s) => s.lineAccountId !== null && !accountIds.has(s.lineAccountId)),
  };
});

export const actions = {
  toggle: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    const body = await readActionBody(c);
    const id = requireId(body);
    const scenario = await runAction(() => requireScenario(id));
    if (scenario.triggerType !== 'friend_add') actionError(400, '友だち追加時のシナリオではありません。');
    await runAction(() => updateScenarioFromBody(id, { isActive: body.isActive === true }));
  }),

  /** アカウントに friend_add のシナリオを無効の状態で作り、詳細へ移る（ステップを入れてから有効にする） */
  create: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    const body = await readActionBody(c);
    const accountId = requireId(body, 'lineAccountId');
    const accounts = await listLineAccountRows();
    if (!accounts.some((a) => a.id === accountId)) actionError(404, 'LINE アカウントが見つかりませんでした。');
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) actionError(400, 'シナリオ名を入力してください。');
    if (name.length > 100) actionError(400, 'シナリオ名は 100 字以内にしてください。');
    const mode = ['relative', 'elapsed', 'absolute_time'].includes(String(body.deliveryMode)) ? body.deliveryMode : 'elapsed';
    const scenario = await runAction(() =>
      createScenarioFromBody({
        name,
        description: typeof body.description === 'string' && body.description.trim() ? body.description.trim() : null,
        triggerType: 'friend_add',
        deliveryMode: mode,
        isActive: false,
        lineAccountId: accountId,
      }),
    );
    return c.redirect(`/admin/scenarios/detail?id=${encodeURIComponent(scenario.id)}` as Href, 303);
  }),
};
