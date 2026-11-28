// /admin/booking/staff のサーバー側。予約を受けるスタッフ（指名なし枠を含む）の一覧、作成、編集、削除。
// 管理 API と同じ関数（salon-admin.ts の listStaff・createStaff・updateStaff・deleteStaff）を呼ぶ。役割は全員。
import { defineHandler, defineHead, type InferProps } from 'void';
import { z } from 'zod';
import { requirePageStaff } from '../../../../src/server/auth/page';
import { ensureOk, invokeAdminHandler, selectedAccountSummary } from '../../../../src/server/booking/admin-views';
import { createStaff, deleteStaff, listStaff, updateStaff } from '../../../../src/server/booking/salon-admin';

export const head = defineHead(() => ({ title: '予約のスタッフ' }));

export interface BookingStaffRow {
  id: string;
  name: string;
  display_name: string;
  role: string | null;
  profile_image_url: string | null;
  bio: string | null;
  sort_order: number;
  is_designation_optional: number;
  is_active: number;
  has_working_hours: number;
}

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const staff = await requirePageStaff(c);
  const account = await selectedAccountSummary(c);
  if (!account) return { account: null, staff: [] as BookingStaffRow[], loadError: false };
  const result = await invokeAdminHandler<{ staff: BookingStaffRow[] }>(c, listStaff, {
    method: 'GET',
    pattern: '/staff',
    query: { account_id: account.id },
    staff,
  });
  return { account, staff: result.ok ? (result.data?.staff ?? []) : [], loadError: !result.ok };
});

const flag = z
  .union([z.boolean(), z.literal('1'), z.literal('0'), z.literal('true'), z.literal('false'), z.literal('on')])
  .optional()
  .transform((v) => v === true || v === '1' || v === 'true' || v === 'on');

const optionalUrl = z
  .string()
  .trim()
  .optional()
  .refine((v) => !v || /^https:\/\/[^\s]+$/.test(v), { error: '画像の URL は https:// で始まる形で入力してください' });

const staffBody = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1, { error: '内部名を入力してください' }).max(100, { error: '内部名は100字以内で入力してください' }),
  display_name: z
    .string()
    .trim()
    .min(1, { error: '表示名を入力してください' })
    .max(100, { error: '表示名は100字以内で入力してください' }),
  role: z.string().trim().max(100, { error: '役職は100字以内で入力してください' }).optional(),
  profile_image_url: optionalUrl,
  bio: z.string().max(2000, { error: '紹介文は2000字以内で入力してください' }).optional(),
  sort_order: z.coerce.number({ error: '並び順を数字で入力してください' }).int({ error: '並び順は整数で入力してください' }),
  is_designation_optional: flag,
  is_active: flag,
});

const ERRORS: Record<string, string> = {
  missing_params: '内部名と表示名を入力してください',
  account_forbidden: 'このアカウントは操作できません',
  missing_account_id: 'サイドバーでアカウントを選択してください',
};

export const actions = {
  save: defineHandler.withValidator({ body: staffBody })(async (c, { body }) => {
    const staff = await requirePageStaff(c);
    const account = await selectedAccountSummary(c);
    if (!account) return ensureOk({ ok: false, status: 400, data: null, error: 'missing_account_id' }, ERRORS, '');
    const payload = {
      name: body.name,
      display_name: body.display_name,
      role: body.role || null,
      profile_image_url: body.profile_image_url || null,
      bio: body.bio?.trim() ? body.bio : null,
      sort_order: body.sort_order,
      is_designation_optional: body.is_designation_optional,
      is_active: body.is_active,
    };
    const result = body.id
      ? await invokeAdminHandler(c, updateStaff, {
          method: 'PUT',
          pattern: '/staff/:id',
          params: { id: body.id },
          query: { account_id: account.id },
          body: payload,
          staff,
        })
      : await invokeAdminHandler(c, createStaff, {
          method: 'POST',
          pattern: '/staff',
          query: { account_id: account.id },
          body: payload,
          staff,
        });
    ensureOk(result, ERRORS, 'スタッフを保存できませんでした');
  }),

  delete: defineHandler.withValidator({ body: z.object({ id: z.string().min(1) }) })(async (c, { body }) => {
    const staff = await requirePageStaff(c);
    const account = await selectedAccountSummary(c);
    if (!account) return ensureOk({ ok: false, status: 400, data: null, error: 'missing_account_id' }, ERRORS, '');
    const result = await invokeAdminHandler(c, deleteStaff, {
      method: 'DELETE',
      pattern: '/staff/:id',
      params: { id: body.id },
      query: { account_id: account.id },
      staff,
    });
    ensureOk(result, ERRORS, 'スタッフを削除できませんでした');
  }),
};
