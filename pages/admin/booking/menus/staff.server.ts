import { defineHandler, defineHead, type InferProps } from 'void';
import { z } from 'zod';
import { requirePageStaff } from '../../../../src/server/auth/page';
import { loadMenuStaffView, saveMenuStaff } from '../../../../src/server/booking/staff-views';

export const head = defineHead(() => ({ title: 'メニューのスタッフ割当' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const staff = await requirePageStaff(c);
  return loadMenuStaffView(c, staff, c.req.query('menu_id') ?? '');
});

const flag = z
  .union([z.boolean(), z.literal('1'), z.literal('0'), z.literal('true'), z.literal('false'), z.literal('on')])
  .transform((v) => v === true || v === '1' || v === 'true' || v === 'on');

const optionalNumber = z.union([z.string(), z.number(), z.null()]).optional();

const saveBody = z.object({
  menu_id: z.string({ error: 'メニューを指定してください' }).min(1, { error: 'メニューを指定してください' }),
  rows: z
    .array(
      z.object({
        staff_id: z.string().min(1),
        is_offered: flag,
        override_duration_minutes: optionalNumber,
        override_price: optionalNumber,
      }),
      { error: 'スタッフの行が正しくありません' },
    )
    .max(500, { error: 'スタッフが多すぎます' }),
});

export const actions = {
  save: defineHandler.withValidator({ body: saveBody })(async (c, { body }) => {
    const staff = await requirePageStaff(c);
    await saveMenuStaff(c, staff, { menuId: body.menu_id, rows: body.rows });
  }),
};
