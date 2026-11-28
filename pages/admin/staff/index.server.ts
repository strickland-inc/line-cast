// /admin/staff のサーバー側。管理画面にログインするスタッフと API キーの管理。owner だけ。
// 処理は src/server/staff/members.ts（/api/staff と同じ関数）。全アカウント共通の画面。
import { defineHandler, defineHead, type InferProps } from 'void';
import { z } from 'zod';
import { requirePageStaff } from '../../../src/server/auth/page';
import { failAction } from '../../../src/server/booking/admin-views';
import { runSettingsAction, setSettingsResult } from '../../../src/server/platform/admin-views';
import {
  createStaffMember,
  deleteStaffMember,
  getStaffMember,
  listStaffMembers,
  regenerateStaffApiKey,
  serializeStaff,
  STAFF_NOT_FOUND,
  updateStaffMember,
} from '../../../src/server/staff';

export const head = defineHead(() => ({ title: 'スタッフ管理' }));

export type Props = InferProps<typeof loader>;

/** 一覧に出すキーは先頭4字と末尾4字だけ。平文は返さない */
function maskForList(key: string): string {
  return key.length > 8 ? `${key.slice(0, 4)}••••••••${key.slice(-4)}` : '••••••••';
}

export const loader = defineHandler(async (c) => {
  const me = await requirePageStaff(c, 'owner');
  const rows = await listStaffMembers();
  return {
    meId: me.id,
    staff: rows.map((row) => ({ ...serializeStaff(row), apiKey: maskForList(row.apiKey) })),
  };
});

const MESSAGES: Record<string, string> = {
  [STAFF_NOT_FOUND]: 'スタッフが見つかりません。画面を読み直してください',
};

/** 画面から作れる役割。owner は作らない */
const role = z.enum(['admin', 'staff'], { error: 'ロールを選んでください' });
const id = z.string().min(1, { error: 'スタッフを指定してください' });
const flag = z
  .union([z.boolean(), z.literal('1'), z.literal('0'), z.literal('true'), z.literal('false')])
  .transform((v) => v === true || v === '1' || v === 'true');
const email = z
  .string()
  .trim()
  .max(254, { error: 'メールアドレスは254字以内で入力してください' })
  .refine((v) => v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), { error: 'メールアドレスの形で入力してください（例 tanaka@example.com）' })
  .optional();
const name = z.string().trim().min(1, { error: '名前を入力してください' }).max(100, { error: '名前は100字以内で入力してください' });

/** owner の行は画面から変えない（操作ボタンを出さない）。サーバーでも断る */
async function requireEditableTarget(targetId: string) {
  const target = await getStaffMember(targetId);
  if (!target) failAction(404, MESSAGES[STAFF_NOT_FOUND]!);
  if (target.role === 'owner') failAction(400, 'オーナーは画面から変更できません');
  return target;
}

export const actions = {
  create: defineHandler.withValidator({ body: z.object({ name, email, role }) })(async (c, { body }) => {
    await requirePageStaff(c, 'owner');
    const row = await runSettingsAction(
      () => createStaffMember({ name: body.name, email: body.email ? body.email : null, role: body.role }),
      MESSAGES,
      'スタッフを追加できませんでした',
    );
    // 発行したキーはこの応答で一度だけ画面に返す
    setSettingsResult(c, { kind: 'apiKey', staffName: row.name, apiKey: row.apiKey });
  }),

  update: defineHandler.withValidator({ body: z.object({ id, name, email, role }) })(async (c, { body }) => {
    await requirePageStaff(c, 'owner');
    await requireEditableTarget(body.id);
    await runSettingsAction(
      () => updateStaffMember(body.id, { name: body.name, email: body.email ? body.email : null, role: body.role }),
      MESSAGES,
      'スタッフを更新できませんでした',
    );
  }),

  setActive: defineHandler.withValidator({ body: z.object({ id, isActive: flag }) })(async (c, { body }) => {
    await requirePageStaff(c, 'owner');
    await requireEditableTarget(body.id);
    await runSettingsAction(() => updateStaffMember(body.id, { isActive: body.isActive }), MESSAGES, '状態を変えられませんでした');
  }),

  regenerate: defineHandler.withValidator({ body: z.object({ id }) })(async (c, { body }) => {
    await requirePageStaff(c, 'owner');
    const target = await requireEditableTarget(body.id);
    const apiKey = await runSettingsAction(() => regenerateStaffApiKey(body.id), MESSAGES, 'API キーを再生成できませんでした');
    setSettingsResult(c, { kind: 'apiKey', staffName: target.name, apiKey });
  }),

  delete: defineHandler.withValidator({ body: z.object({ id }) })(async (c, { body }) => {
    const me = await requirePageStaff(c, 'owner');
    await requireEditableTarget(body.id);
    await runSettingsAction(() => deleteStaffMember(body.id, me), MESSAGES, 'スタッフを削除できませんでした');
  }),
};
