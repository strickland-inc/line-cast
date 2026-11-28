// /admin/reminders。リマインダーの一覧、作成、有効の切り替え、削除、ステップの追加と削除。
// 選択中のアカウントの行だけを出す。作成では、選択中のアカウントの line_account_id を入れる（NULL だと一覧に出ない）。
// 権限は API（routes/api/reminders）と同じ。見るのは全員、作成・変更・削除とステップの変更は owner・admin（loader は viewer.canManage を返し、画面は権限の無い人にボタンを出さない）。
import { defineHandler, defineHead, type InferProps } from 'void';
import { requirePageStaff } from '../../../src/server/auth/page';
import { MANAGER_ROLES, actionError, pageContext, readActionBody, requireId, runAction, uploadImageFromAction } from '../../../src/server/delivery-admin/page';
import {
  addReminderStep,
  createReminder,
  deleteReminder,
  deleteReminderStep,
  getReminder,
  listReminders,
  serializeReminder,
  updateReminder,
} from '../../../src/server/reminders';
import { listStepsByReminder } from '../../../src/server/reminders/admin-views';
import { validateMessageContent } from '../../../src/ui/delivery/messages';
import { MAX_OFFSET_MINUTES } from '../../../src/ui/delivery/reminders/offset';

export const head = defineHead(() => ({ title: 'リマインダー' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const { viewer, accountId, account } = await pageContext(c);
  const rows = accountId ? await listReminders(accountId) : [];
  const steps = await listStepsByReminder(rows.map((r) => r.id));
  return {
    viewer,
    accountId,
    account,
    reminders: rows.map((row) => ({ ...serializeReminder(row), steps: steps.get(row.id) ?? [] })),
  };
});

const STEP_TYPES = ['text', 'image', 'flex'];

async function requireOwnReminder(id: string, accountId: string | null): Promise<void> {
  const row = await getReminder(id);
  if (!row) actionError(404, '対象が見つかりませんでした。一覧から開き直してください。');
  if (row.lineAccountId !== accountId) actionError(403, '選択中のアカウントのリマインダーではありません。サイドバーでアカウントを選び直してください。');
}

export const actions = {
  /** 選択中のアカウントの line_account_id を入れて作る */
  create: defineHandler(async (c) => {
    const { accountId } = await pageContext(c, ...MANAGER_ROLES);
    const body = await readActionBody(c);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) actionError(400, 'リマインダー名を入力してください。');
    if (name.length > 100) actionError(400, 'リマインダー名は 100 字以内にしてください。');
    if (!accountId) actionError(400, 'LINE アカウントが選ばれていません。サイドバーで選んでください。');
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    await runAction(() => createReminder({ name, description: description || null, lineAccountId: accountId }));
  }),

  toggle: defineHandler(async (c) => {
    const { accountId } = await pageContext(c, ...MANAGER_ROLES);
    const body = await readActionBody(c);
    const id = requireId(body);
    await requireOwnReminder(id, accountId);
    await runAction(() => updateReminder(id, { isActive: body.isActive === true }));
  }),

  delete: defineHandler(async (c) => {
    const { accountId } = await pageContext(c, ...MANAGER_ROLES);
    const id = requireId(await readActionBody(c));
    await requireOwnReminder(id, accountId);
    await deleteReminder(id);
  }),

  addStep: defineHandler(async (c) => {
    const { accountId } = await pageContext(c, ...MANAGER_ROLES);
    const body = await readActionBody(c);
    const reminderId = requireId(body, 'reminderId');
    await requireOwnReminder(reminderId, accountId);
    const offsetMinutes = body.offsetMinutes;
    if (typeof offsetMinutes !== 'number' || !Number.isInteger(offsetMinutes)) actionError(400, '送る時刻を分の整数で指定してください。');
    if (Math.abs(offsetMinutes) > MAX_OFFSET_MINUTES) actionError(400, '送る時刻は基準時刻の前後 365 日以内にしてください。');
    const messageType = typeof body.messageType === 'string' ? body.messageType : '';
    if (!STEP_TYPES.includes(messageType)) actionError(400, 'メッセージの種類を選んでください。');
    const messageContent = typeof body.messageContent === 'string' ? body.messageContent : '';
    const problem = validateMessageContent(messageType, messageContent);
    if (problem) actionError(400, problem);
    await runAction(() => addReminderStep(reminderId, { offsetMinutes, messageType, messageContent }));
  }),

  deleteStep: defineHandler(async (c) => {
    const { accountId } = await pageContext(c, ...MANAGER_ROLES);
    const body = await readActionBody(c);
    const reminderId = requireId(body, 'reminderId');
    await requireOwnReminder(reminderId, accountId);
    await deleteReminderStep(reminderId, requireId(body, 'stepId'));
  }),

  uploadImage: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    await uploadImageFromAction(c);
  }),
};
