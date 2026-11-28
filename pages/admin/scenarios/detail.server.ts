// /admin/scenarios/detail?id=。シナリオ1件の基本情報とステップの編集、到達率、一括プレビュー。
// 閲覧は全員。変更は owner・admin。
import { defineHandler, defineHead, type InferProps } from 'void';
import { requirePageStaff } from '../../../src/server/auth/page';
import { listAdminTags } from '../../../src/server/crm/tag-admin';
import {
  MANAGER_ROLES,
  actionError,
  pageContext,
  readActionBody,
  requireId,
  runAction,
  setActionResult,
  uploadImageFromAction,
} from '../../../src/server/delivery-admin/page';
import { normalizeStoredMessageType } from '../../../src/server/messages/build';
import { resolveStepContent } from '../../../src/server/messages/templates';
import {
  addStepFromBody,
  deleteStep,
  previewScenario,
  reorderSteps,
  requireScenario,
  scenarioStats,
  serializeScenario,
  serializeStep,
  updateScenarioFromBody,
  updateStepFromBody,
} from '../../../src/server/scenario-admin';
import { getScenarioSteps } from '../../../src/server/scenarios';
import { getTemplate, listTemplatesWithUsage } from '../../../src/server/templates';

export const head = defineHead(() => ({ title: 'シナリオの詳細' }));

export type Props = InferProps<typeof loader>;

async function optional<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (error) {
    console.error('[scenario-detail] optional load failed', error);
    return null;
  }
}

export const loader = defineHandler(async (c) => {
  const { viewer } = await pageContext(c);
  const id = c.req.query('id') ?? '';
  if (!id) return { viewer, state: 'missing-id' as const };
  const row = await optional(() => requireScenario(id));
  if (!row) return { viewer, state: 'not-found' as const };
  const steps = await getScenarioSteps(id);
  // 到達率・テンプレート・タグは、読めなくても編集はできる（失敗は黙って無視せず、画面に文を出す）
  const [stats, templates, tags, resolved] = await Promise.all([
    optional(() => scenarioStats(id)),
    optional(() => listTemplatesWithUsage()),
    optional(() => listAdminTags(false)),
    Promise.all(steps.map((s) => resolveStepContent(s))),
  ]);
  return {
    viewer,
    state: 'ok' as const,
    scenario: serializeScenario(row),
    steps: steps.map((s, i) => ({
      ...serializeStep(s),
      resolvedType: resolved[i]!.messageType,
      resolvedContent: resolved[i]!.messageContent,
    })),
    stats,
    templates: templates?.map((t) => ({ id: t.id, name: t.name, messageType: t.messageType, messageContent: t.messageContent })) ?? null,
    tags: tags?.map((t) => ({ id: t.id, name: t.name })) ?? null,
  };
});

function scenarioIdOf(c: { req: { query(k: string): string | undefined } }, body: Record<string, unknown>): string {
  const id = (typeof body.scenarioId === 'string' && body.scenarioId) || c.req.query('id');
  if (!id) actionError(400, 'シナリオが指定されていません。');
  return id;
}

const isInt = (v: unknown, min: number, max = Number.MAX_SAFE_INTEGER): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/**
 * 画面のステップのフォームを、API と同じ本文に直す。配信方式に合わない日時の項目は送らない。
 * テンプレート指定なら、テンプレートの種別（carousel は flex）と本文をステップにも写す（テンプレートが消えたときの予備）。
 */
async function stepBody(mode: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  if (!isInt(body.stepOrder, 1, 10_000)) actionError(400, 'ステップの番号は 1 以上の整数にしてください。');
  out.stepOrder = body.stepOrder;

  if (mode === 'relative') {
    if (!isInt(body.delayMinutes, 0, 525_600)) actionError(400, '前のステップからの間隔は 0 分以上、365 日以下にしてください。');
    out.delayMinutes = body.delayMinutes;
  } else if (mode === 'elapsed') {
    if (!isInt(body.offsetDays, 0, 365)) actionError(400, '日数は 0〜365 の整数にしてください。');
    if (!isInt(body.offsetMinutes, 0, 1439)) actionError(400, '時間と分は 0 時間 0 分〜23 時間 59 分にしてください。');
    out.offsetDays = body.offsetDays;
    out.offsetMinutes = body.offsetMinutes;
  } else {
    if (!isInt(body.offsetDays, 0, 365)) actionError(400, '日数は 0〜365 の整数にしてください。');
    if (typeof body.deliveryTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(body.deliveryTime)) actionError(400, '配信する時刻を選んでください。');
    out.offsetDays = body.offsetDays;
    out.deliveryTime = body.deliveryTime;
  }

  const templateId = typeof body.templateId === 'string' && body.templateId ? body.templateId : null;
  if (templateId) {
    const tpl = await getTemplate(templateId);
    if (!tpl) actionError(400, '選んだテンプレートが見つかりません。');
    out.templateId = templateId;
    out.messageType = normalizeStoredMessageType(tpl.messageType) === 'image' || normalizeStoredMessageType(tpl.messageType) === 'flex' ? normalizeStoredMessageType(tpl.messageType) : 'text';
    out.messageContent = tpl.messageContent;
  } else {
    const type = body.messageType === 'carousel' ? 'flex' : body.messageType;
    if (type !== 'text' && type !== 'image' && type !== 'flex') actionError(400, 'メッセージの種類を選んでください。');
    if (typeof body.messageContent !== 'string' || !body.messageContent.trim()) actionError(400, '本文を入力してください。');
    if (type !== 'text') {
      try {
        JSON.parse(body.messageContent);
      } catch {
        actionError(400, type === 'flex' ? 'Flex メッセージの JSON が不正です。' : '画像の指定が不正です。');
      }
    }
    out.templateId = null;
    out.messageType = type;
    out.messageContent = body.messageContent;
  }

  out.onReachTagId = typeof body.onReachTagId === 'string' && body.onReachTagId ? body.onReachTagId : null;

  const conditionType = typeof body.conditionType === 'string' ? body.conditionType : '';
  if (conditionType) {
    if (!['tag_exists', 'tag_not_exists', 'metadata_equals', 'metadata_not_equals'].includes(conditionType)) actionError(400, '条件の種類が正しくありません。');
    if (typeof body.conditionValue !== 'string' || !body.conditionValue) {
      actionError(400, conditionType.startsWith('tag') ? '条件に使うタグを選んでください。' : '条件に使う属性の名前を入力してください。');
    }
    out.conditionType = conditionType;
    out.conditionValue = body.conditionValue;
    if (body.nextStepOnFalse === null || body.nextStepOnFalse === undefined || body.nextStepOnFalse === '') out.nextStepOnFalse = null;
    else if (isInt(body.nextStepOnFalse, 1, 10_000)) out.nextStepOnFalse = body.nextStepOnFalse;
    else actionError(400, '条件に合わないときの飛び先を選び直してください。');
  } else {
    out.conditionType = '';
    out.conditionValue = null;
    out.nextStepOnFalse = null;
  }
  return out;
}

export const actions = {
  /** 基本情報（名前、説明、開始条件、有効）。配信方式とトリガーのタグは変えない */
  update: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    const body = await readActionBody(c);
    const id = scenarioIdOf(c, body);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) actionError(400, 'シナリオ名を入力してください。');
    if (name.length > 100) actionError(400, 'シナリオ名は 100 字以内にしてください。');
    if (!['friend_add', 'tag_added', 'manual'].includes(String(body.triggerType))) actionError(400, '開始条件を選んでください。');
    await runAction(() =>
      updateScenarioFromBody(id, {
        name,
        description: typeof body.description === 'string' ? body.description : null,
        triggerType: body.triggerType,
        isActive: body.isActive === true,
      }),
    );
  }),

  addStep: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    const body = await readActionBody(c);
    const scenario = await runAction(() => requireScenario(scenarioIdOf(c, body)));
    const payload = await stepBody(scenario.deliveryMode, body);
    if (payload.conditionType === '') delete payload.conditionType;
    await runAction(() => addStepFromBody(scenario.id, payload));
  }),

  updateStep: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    const body = await readActionBody(c);
    const scenario = await runAction(() => requireScenario(scenarioIdOf(c, body)));
    const stepId = requireId(body, 'stepId');
    const payload = await stepBody(scenario.deliveryMode, body);
    await runAction(() => updateStepFromBody(scenario.id, stepId, payload));
  }),

  deleteStep: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    const body = await readActionBody(c);
    await deleteStep(scenarioIdOf(c, body), requireId(body, 'stepId'));
  }),

  /** 隣のステップと番号を入れ替える。分岐の飛び先も一緒に書き換わる */
  swap: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    const body = await readActionBody(c);
    const id = scenarioIdOf(c, body);
    const a = requireId(body, 'stepId');
    const b = requireId(body, 'otherStepId');
    const steps = await getScenarioSteps(id);
    const sa = steps.find((s) => s.id === a);
    const sb = steps.find((s) => s.id === b);
    if (!sa || !sb) actionError(404, 'ステップが見つかりませんでした。画面を読み込み直してください。');
    await runAction(() =>
      reorderSteps(id, {
        orders: [
          { stepId: sa.id, stepOrder: sb.stepOrder },
          { stepId: sb.id, stepOrder: sa.stepOrder },
        ],
      }),
    );
  }),

  /** 一括プレビュー。起点の日時（JST）から、ステップごとの配信予定を返す */
  preview: defineHandler(async (c) => {
    await requirePageStaff(c);
    const body = await readActionBody(c);
    const startAt = typeof body.startAt === 'string' && body.startAt ? body.startAt : undefined;
    const result = await runAction(() => previewScenario(scenarioIdOf(c, body), startAt), 'プレビューを作れませんでした');
    setActionResult(c, { kind: 'preview', ...result });
  }),

  uploadImage: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    await uploadImageFromAction(c);
  }),
};
