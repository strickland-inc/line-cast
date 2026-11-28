// /admin/templates。メッセージテンプレートの一覧、作成、編集、削除。
// テンプレートは LINE アカウントで絞らない。権限は API（routes/api/templates）と同じ。見るのは全員、作成・変更・削除・画像の置き場は owner・admin（loader は viewer.canManage を返し、画面は権限の無い人にボタンを出さない）。
import { defineHandler, defineHead, type InferProps } from 'void';
import type { Href } from 'void/routes';
import { requirePageStaff } from '../../../src/server/auth/page';
import {
  MANAGER_ROLES,
  actionError,
  pageContext,
  readActionBody,
  requireId,
  runAction,
  uploadImageFromAction,
} from '../../../src/server/delivery-admin/page';
import {
  createTemplate,
  deleteTemplate,
  getTemplate,
  getTemplateDetail,
  getTemplateUsages,
  listTemplatesWithUsage,
  TEMPLATE_MESSAGE_TYPES,
  updateTemplate,
} from '../../../src/server/templates';
import { validateMessageContent } from '../../../src/ui/delivery/messages';
import { matchesTemplateFilter, parseTemplateFilter, templatesHref } from '../../../src/ui/delivery/templates/filters';

export const head = defineHead(() => ({ title: 'メッセージテンプレート' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const { viewer, account } = await pageContext(c);
  const filter = parseTemplateFilter(c.req.query('filter'));
  const id = c.req.query('id') || null;

  const all = await listTemplatesWithUsage();
  const templates = all.filter((t) => matchesTemplateFilter(filter, t));

  let detail = null;
  let detailError: string | null = null;
  if (id) {
    try {
      const [base, usages] = await Promise.all([getTemplateDetail(id), getTemplateUsages(id)]);
      detail = { ...base, scenarioSteps: usages.scenarioSteps };
    } catch {
      detailError = '指定されたテンプレートが見つかりませんでした。削除されたか、URL が違います。';
    }
  }
  return { viewer, account, filter, totalCount: all.length, templates, detail, detailError };
});

const MAX_NAME = 100;
/** 削除を断る文に名前で挙げるオートメーションの数。それより多いときは「ほか N 件」 */
const MAX_LISTED_NAMES = 5;

function readName(body: Record<string, unknown>): string {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) actionError(400, 'テンプレート名を入力してください。');
  if (name.length > MAX_NAME) actionError(400, `テンプレート名は ${MAX_NAME} 字以内にしてください。`);
  return name;
}

function checkContent(type: string, content: string): void {
  const problem = validateMessageContent(type, content);
  if (problem) actionError(400, problem);
}

function filterOf(body: Record<string, unknown>) {
  return parseTemplateFilter(typeof body.filter === 'string' ? body.filter : null);
}

export const actions = {
  create: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    const body = await readActionBody(c);
    const name = readName(body);
    const messageType = typeof body.messageType === 'string' ? body.messageType : '';
    if (!(TEMPLATE_MESSAGE_TYPES as readonly string[]).includes(messageType)) actionError(400, 'メッセージの種類を選んでください。');
    const messageContent = typeof body.messageContent === 'string' ? body.messageContent : '';
    checkContent(messageType, messageContent);
    const category = typeof body.category === 'string' && body.category.trim() ? body.category.trim() : 'general';
    const created = await runAction(() => createTemplate({ name, category, messageType, messageContent }));
    return c.redirect(templatesHref(filterOf(body), created.id) as Href, 303);
  }),

  /** 変えた項目（name、messageContent）だけを受け取って更新する */
  update: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    const body = await readActionBody(c);
    const id = requireId(body);
    const patch: { name?: string; messageContent?: string } = {};
    if (body.name !== undefined) patch.name = readName(body);
    if (body.messageContent !== undefined) {
      const current = await getTemplate(id);
      if (!current) actionError(404, '対象が見つかりませんでした。一覧から開き直してください。');
      const messageContent = typeof body.messageContent === 'string' ? body.messageContent : '';
      checkContent(current.messageType, messageContent);
      patch.messageContent = messageContent;
    }
    if (Object.keys(patch).length === 0) actionError(400, '変更した項目がありません。');
    await runAction(() => updateTemplate(id, patch));
  }),

  delete: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    const body = await readActionBody(c);
    const id = requireId(body);
    const result = await runAction(() => deleteTemplate(id));
    if (!result.deleted) {
      const names = result.usedBy.automations.slice(0, MAX_LISTED_NAMES).map((a) => `「${a.name}」`).join('、');
      const rest = result.usedBy.automations.length - MAX_LISTED_NAMES;
      const listed = rest > 0 ? `${names}ほか ${rest} 件` : names;
      actionError(
        409,
        `オートメーション ${result.usedBy.automations.length} 件（${listed}）がこのテンプレートを参照しているため、削除できません。先に参照を外してください。`,
      );
    }
    return c.redirect(templatesHref(filterOf(body)) as Href, 303);
  }),

  uploadImage: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    await uploadImageFromAction(c);
  }),
};
