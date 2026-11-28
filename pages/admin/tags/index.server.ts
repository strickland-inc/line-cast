// /admin/tags（タグ管理）。タグの作成（全員）、マイルの設定と削除（owner・admin）。
// タグは全アカウント共通なので、アカウントで絞らない（見出しの説明でそう示す）。
import { HTTPException } from 'hono/http-exception';
import { defineHead, type InferProps } from 'void';
import { defineHandler, ValidationError } from 'void/handler';
import { z } from 'zod';
import { requirePageStaff } from '../../../src/server/auth/page';
import {
  createAdminTag,
  deleteAdminTag,
  listAdminTags,
  parseTagMileageSettings,
  updateTagMileage,
} from '../../../src/server/crm/tag-admin';
import { ApiError } from '../../../src/server/http';

export const head = defineHead(() => ({ title: 'タグ管理' }));

export type Props = InferProps<typeof loader>;

const MANAGERS = ['owner', 'admin'] as const;

export const loader = defineHandler(async (c) => {
  const staff = await requirePageStaff(c);
  const canManage = (MANAGERS as readonly string[]).includes(staff.role);
  try {
    return { tags: await listAdminTags(true), canManage, failed: false };
  } catch (error) {
    console.error('[admin-tags] list failed', error);
    return { tags: [], canManage, failed: true };
  }
});

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

const createBody = z.object({
  name: z.string({ error: 'タグ名を入力してください。' }).trim().min(1, { error: 'タグ名を入力してください。' }).max(50, { error: 'タグ名は50字までです。' }),
  color: z.string().regex(HEX_COLOR, { error: '色は #RRGGBB の形で選んでください。' }),
});

/** 全角の数字も受ける。空は null */
function toNumber(raw: unknown): number | null {
  if (raw === undefined || raw === null) return null;
  const text = String(raw).trim().replace(/[０-９．]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  if (text === '') return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : Number.NaN;
}

const mileageBody = z.object({
  tagId: z.string().min(1, { error: 'タグがありません。' }),
  rewardMiles: z.unknown().optional(),
  referralRewardMiles: z.unknown().optional(),
  multiplier: z.unknown().optional(),
  multiplierPriority: z.unknown().optional(),
});

export const actions = {
  create: defineHandler.withValidator({ body: createBody })(async (c, { body }) => {
    await requirePageStaff(c);
    const existing = await listAdminTags(false);
    const same = existing.find((t) => t.name === body.name);
    if (same) throw new ValidationError({ name: `タグ「${body.name}」は既に存在します。` });
    try {
      await createAdminTag({ name: body.name, color: body.color });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        throw new ValidationError({ name: `タグ「${body.name}」は既に存在します。` });
      }
      throw error;
    }
  }),

  saveMileage: defineHandler.withValidator({ body: mileageBody })(async (c, { body }) => {
    await requirePageStaff(c, ...MANAGERS);
    const reward = toNumber(body.rewardMiles) ?? 0;
    const referral = toNumber(body.referralRewardMiles) ?? 0;
    const multiplier = toNumber(body.multiplier);
    const priority = toNumber(body.multiplierPriority) ?? 0;
    const errors: Record<string, string> = {};
    const isMiles = (n: number) => Number.isInteger(n) && n >= 0 && n <= 1_000_000;
    if (!isMiles(reward)) errors.rewardMiles = '獲得マイルは 0 から 1,000,000 までの整数で入力してください。';
    if (!isMiles(referral)) errors.referralRewardMiles = '紹介者マイルは 0 から 1,000,000 までの整数で入力してください。';
    if (multiplier !== null && !(multiplier >= 0.1 && multiplier <= 10)) {
      errors.multiplier = '行動倍率は 0.1 から 10 までの数で入力してください。倍率を使わないときは空にします。';
    }
    if (!(Number.isInteger(priority) && priority >= 0 && priority <= 1000)) {
      errors.multiplierPriority = '優先度は 0 から 1,000 までの整数で入力してください。';
    }
    if (Object.keys(errors).length > 0) throw new ValidationError(errors);
    const settings = parseTagMileageSettings({
      rewardMiles: reward,
      referralRewardMiles: referral,
      multiplierBps: multiplier === null ? null : Math.round(multiplier * 10_000),
      multiplierPriority: priority,
    });
    try {
      await updateTagMileage(body.tagId, settings);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) throw new HTTPException(404, { message: 'タグが見つかりません。画面を読み直してください。' });
      throw error;
    }
  }),

  delete: defineHandler.withValidator({ body: z.object({ tagId: z.string().min(1, { error: 'タグがありません。' }) }) })(
    async (c, { body }) => {
      await requirePageStaff(c, ...MANAGERS);
      const tag = (await listAdminTags(false)).find((t) => t.id === body.tagId);
      try {
        await deleteAdminTag(body.tagId);
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          throw new HTTPException(409, {
            message: `タグ「${tag?.name ?? ''}」はアフィリエイトオファー等で使用中のため削除できません。`,
          });
        }
        throw error;
      }
    },
  ),
};
