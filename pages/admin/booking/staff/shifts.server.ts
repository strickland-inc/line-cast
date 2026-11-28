// /admin/booking/staff/shifts?staff_id= のサーバー側。スタッフ1人の毎週の受付時間、Google カレンダー連携、日付別の応急枠。
// 読み書きは src/server/booking/staff-views.ts。役割は全員。選択中のアカウントのスタッフだけを扱い、別のアカウントの ID は開けない。
// Google との接続は、ここでは認可 URL への転送までを行う。接続の保存は Google から戻った先（公開の callback）が行い、トークンは暗号化して保存される。
import { HTTPException } from 'hono/http-exception';
import { defineHandler, defineHead, type InferProps } from 'void';
import type { Href } from 'void/routes';
import { z } from 'zod';
import { requirePageStaff } from '../../../../src/server/auth/page';
import {
  connectServiceAccountCalendar,
  disconnectCalendar,
  googleAuthorizationUrl,
  loadShiftsView,
  readGoogleResult,
  removeShift,
  saveWeeklyHours,
} from '../../../../src/server/booking/staff-views';

export const head = defineHead(() => ({ title: '受付時間とカレンダー連携' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const staff = await requirePageStaff(c);
  const view = await loadShiftsView(c, staff, c.req.query('staff_id') ?? '');
  return { ...view, googleResult: readGoogleResult(c.req.query('google')) };
});

const staffId = z.string({ error: 'スタッフを指定してください' }).min(1, { error: 'スタッフを指定してください' });

const flag = z
  .union([z.boolean(), z.literal('1'), z.literal('0'), z.literal('true'), z.literal('false'), z.literal('on')])
  .transform((v) => v === true || v === '1' || v === 'true' || v === 'on');

const weeklyBody = z.object({
  staff_id: staffId,
  days: z
    .array(
      z.object({
        weekday: z.number({ error: '曜日の値が正しくありません' }),
        enabled: flag,
        start: z.string().optional(),
        end: z.string().optional(),
      }),
      { error: '受付時間の形が正しくありません' },
    )
    .max(7, { error: '曜日は7つまでです' }),
});

/** 戻り先。Google の認可を始められなかったときは、画面の「接続できませんでした」に戻す */
function shiftsHref(id: string, google?: 'error'): Href {
  const params = new URLSearchParams();
  if (id) params.set('staff_id', id);
  if (google) params.set('google', google);
  const query = params.toString();
  return `/admin/booking/staff/shifts${query ? `?${query}` : ''}` as Href;
}

export const actions = {
  saveWeekly: defineHandler.withValidator({ body: weeklyBody })(async (c, { body }) => {
    const staff = await requirePageStaff(c);
    await saveWeeklyHours(c, staff, {
      staffId: body.staff_id,
      days: body.days.map((d) => ({ weekday: d.weekday, enabled: d.enabled, start: d.start, end: d.end })),
    });
  }),

  connectCalendar: defineHandler.withValidator({
    body: z.object({
      staff_id: staffId,
      calendar_id: z
        .string({ error: 'カレンダー ID を入力してください' })
        .trim()
        .min(1, { error: 'カレンダー ID を入力してください' })
        .max(1024, { error: 'カレンダー ID は1024字以内で入力してください' }),
    }),
  })(async (c, { body }) => {
    const staff = await requirePageStaff(c);
    await connectServiceAccountCalendar(c, staff, body.staff_id, body.calendar_id);
  }),

  disconnectGoogle: defineHandler.withValidator({ body: z.object({ staff_id: staffId }) })(async (c, { body }) => {
    const staff = await requirePageStaff(c);
    await disconnectCalendar(c, staff, body.staff_id);
  }),

  deleteShift: defineHandler.withValidator({
    body: z.object({ staff_id: staffId, shift_id: z.string({ error: '応急枠を指定してください' }).min(1, { error: '応急枠を指定してください' }) }),
  })(async (c, { body }) => {
    const staff = await requirePageStaff(c);
    await removeShift(c, staff, body.staff_id, body.shift_id);
  }),

  /** ブラウザの普通のフォーム送信（JS なしでも動く）。Google の認可画面へ 303 で転送する。失敗は画面の google=error に戻す */
  connectGoogle: defineHandler(async (c) => {
    const staff = await requirePageStaff(c);
    const id = c.req.query('staff_id') ?? '';
    try {
      if (!id) throw new Error('staff_id_missing');
      return c.redirect((await googleAuthorizationUrl(c, staff, id)) as Href, 303);
    } catch (error) {
      if (error instanceof HTTPException && error.res) throw error;
      // 理由の文字だけを残す（URL や state は書かない）
      console.error('[booking] Google OAuth start failed', error instanceof Error ? error.message : 'unknown');
      return c.redirect(shiftsHref(id, 'error'), 303);
    }
  }),
};
