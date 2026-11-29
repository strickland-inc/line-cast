// /admin/conversions。CV ポイントの定義（全アカウント共通）と、選択中のアカウントの CV 件数・売上の集計。
// 集計は選択中のアカウントで絞り、期間でも絞れる。作成と削除の失敗は画面に出す。
import { defineHandler, defineHead, type InferProps } from 'void';
import { z } from 'zod';
import { readSelectedAccount } from '../../../src/server/admin-shell';
import { loadSafely, pageContext, pageGuard } from '../../../src/server/analytics/page';
import { createConversionPoint, deleteConversionPoint, listConversionPoints, serializePoint } from '../../../src/server/conversions';
import {
  conversionReportForAccount,
  parseConversionPeriod,
  periodStart,
} from '../../../src/server/conversions/admin-views';
import { CONVERSION_EVENT_TYPES } from '../../../src/ui/analytics/labels';

export const head = defineHead(() => ({ title: 'コンバージョン計測' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const { accountId } = await pageContext(c);
  const period = parseConversionPeriod(c.req.query('period'));
  const account = await readSelectedAccount(c);
  const { data, loadFailed } = await loadSafely(
    'conversions',
    async () => {
      const [points, report] = await Promise.all([listConversionPoints(), conversionReportForAccount(accountId, periodStart(period))]);
      return { points: points.map(serializePoint), report };
    },
    { points: [] as ReturnType<typeof serializePoint>[], report: [] as Awaited<ReturnType<typeof conversionReportForAccount>> },
  );
  return {
    ...data,
    loadFailed,
    period,
    accountName: account ? (account.displayName ?? account.name) : null,
  };
});

const eventTypes = CONVERSION_EVENT_TYPES.map((t) => t.value) as [string, ...string[]];

const createBody = z.object({
  name: z.string({ error: 'CV名を入力してください' }).trim().min(1, { error: 'CV名を入力してください' }).max(100, { error: 'CV名は100文字以内で入力してください' }),
  eventType: z.enum(eventTypes, { error: 'イベントタイプを選んでください' }),
  value: z
    .union([z.number(), z.string()])
    .nullish()
    .transform((v, ctx) => {
      if (v === null || v === undefined || v === '') return null;
      const n = typeof v === 'number' ? v : Number(v);
      if (!Number.isInteger(n) || n < 0) {
        ctx.addIssue({ code: 'custom', message: '金額は0以上の整数で入力してください' });
        return z.NEVER;
      }
      return n;
    }),
});

const deleteBody = z.object({ id: z.string({ error: 'id is required' }).min(1) });

// CV ポイントの作成と削除は全員ができる
export const actions = {
  create: defineHandler(
    pageGuard(),
    defineHandler.withValidator({ body: createBody })(async (_c, { body }) => {
      await createConversionPoint({ name: body.name, eventType: body.eventType, value: body.value });
    }),
  ),
  delete: defineHandler(
    pageGuard(),
    defineHandler.withValidator({ body: deleteBody })(async (_c, { body }) => {
      await deleteConversionPoint(body.id);
    }),
  ),
};
