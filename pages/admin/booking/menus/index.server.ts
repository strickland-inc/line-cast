// /admin/booking/menus のサーバー側。サイドバーで選んだアカウントの予約メニューの一覧と、作成・編集・削除。
// 処理は管理 API と同じ関数（src/server/booking/salon-admin.ts）を呼ぶ。役割は全員。
import { tags } from '@schema';
import { defineHandler, defineHead, type InferProps } from 'void';
import { asc, db } from 'void/db';
import { z } from 'zod';
import { requirePageStaff } from '../../../../src/server/auth/page';
import {
  ensureOk,
  invokeAdminHandler,
  selectedAccountSummary,
  workerBase,
} from '../../../../src/server/booking/admin-views';
import { createMenu, deleteMenu, listMenus, updateMenu } from '../../../../src/server/booking/salon-admin';

export const head = defineHead(() => ({ title: 'メニュー' }));

export interface MenuRow {
  id: string;
  name: string;
  category_label: string | null;
  description: string | null;
  duration_minutes: number;
  buffer_after_minutes: number;
  base_price: number;
  sort_order: number;
  is_active: number;
  auto_tag_id: string | null;
}

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const staff = await requirePageStaff(c);
  const account = await selectedAccountSummary(c);
  if (!account) return { account: null, menus: [] as MenuRow[], tags: [], base: '', loadError: false };
  const [result, tagRows] = await Promise.all([
    invokeAdminHandler<{ menus: MenuRow[] }>(c, listMenus, {
      method: 'GET',
      pattern: '/menus',
      query: { account_id: account.id },
      staff,
    }),
    db.select({ id: tags.id, name: tags.name }).from(tags).orderBy(asc(tags.name)),
  ]);
  return {
    account,
    menus: result.ok ? (result.data?.menus ?? []) : [],
    tags: tagRows,
    base: workerBase(c),
    loadError: !result.ok,
  };
});

const intField = (label: string, min: number) =>
  z.coerce
    .number({ error: `${label}を数字で入力してください` })
    .int({ error: `${label}は整数で入力してください` })
    .min(min, { error: `${label}は${min}以上で入力してください` });

const flag = z
  .union([z.boolean(), z.literal('1'), z.literal('0'), z.literal('true'), z.literal('false'), z.literal('on')])
  .optional()
  .transform((v) => v === true || v === '1' || v === 'true' || v === 'on');

const menuBody = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1, { error: 'メニュー名を入力してください' }).max(200, { error: 'メニュー名は200字以内で入力してください' }),
  category_label: z.string().trim().optional(),
  description: z.string().optional(),
  duration_minutes: intField('所要時間', 1),
  buffer_after_minutes: intField('後バッファ', 0),
  base_price: intField('料金', 0),
  sort_order: z.coerce.number({ error: '並び順を数字で入力してください' }).int({ error: '並び順は整数で入力してください' }),
  auto_tag_id: z.string().optional(),
  is_active: flag,
});

const SAVE_ERRORS: Record<string, string> = {
  missing_params: 'メニュー名・所要時間・料金を入力してください',
  tag_not_found: '選んだタグが見つかりません。タグを選び直してください',
  account_forbidden: 'このアカウントは操作できません',
  missing_account_id: 'サイドバーでアカウントを選択してください',
};

export const actions = {
  save: defineHandler.withValidator({ body: menuBody })(async (c, { body }) => {
    const staff = await requirePageStaff(c);
    const account = await selectedAccountSummary(c);
    if (!account) return ensureOk({ ok: false, status: 400, data: null, error: 'missing_account_id' }, SAVE_ERRORS, '');
    const payload = {
      name: body.name,
      category_label: body.category_label || null,
      description: body.description?.trim() ? body.description : null,
      duration_minutes: body.duration_minutes,
      buffer_after_minutes: body.buffer_after_minutes,
      base_price: body.base_price,
      sort_order: body.sort_order,
      auto_tag_id: body.auto_tag_id || null,
      is_active: body.is_active,
    };
    const result = body.id
      ? await invokeAdminHandler(c, updateMenu, {
          method: 'PUT',
          pattern: '/menus/:id',
          params: { id: body.id },
          query: { account_id: account.id },
          body: payload,
          staff,
        })
      : await invokeAdminHandler(c, createMenu, {
          method: 'POST',
          pattern: '/menus',
          query: { account_id: account.id },
          body: payload,
          staff,
        });
    ensureOk(result, SAVE_ERRORS, 'メニューを保存できませんでした');
  }),

  delete: defineHandler.withValidator({ body: z.object({ id: z.string().min(1) }) })(async (c, { body }) => {
    const staff = await requirePageStaff(c);
    const account = await selectedAccountSummary(c);
    if (!account) return ensureOk({ ok: false, status: 400, data: null, error: 'missing_account_id' }, SAVE_ERRORS, '');
    const result = await invokeAdminHandler(c, deleteMenu, {
      method: 'DELETE',
      pattern: '/menus/:id',
      params: { id: body.id },
      query: { account_id: account.id },
      staff,
    });
    ensureOk(result, SAVE_ERRORS, 'メニューを削除できませんでした');
  }),
};
