// /admin/scoring（サイドバーの名前は「マイル」）。マイルの付与ルールの調整と、同じ人をまとめた保有マイルのランキング。
// 対象のアカウントはサイドバーで選んだアカウントに従う。
// ルールの変更（有効・無効、付与マイル）は owner・admin だけ。
import { defineHandler, defineHead, type InferProps } from 'void';
import { z } from 'zod';
import { readSelectedAccount } from '../../../src/server/admin-shell';
import { actionError, loadSafely, pageContext, pageGuard } from '../../../src/server/analytics/page';
import { getMileageAdminOverview, listMileageRules, serializeMileageRule, updateMileageRule } from '../../../src/server/scoring';

export const head = defineHead(() => ({ title: 'マイル' }));

export const SCORING_PAGE_SIZE = 50;

export type Props = InferProps<typeof loader>;

type Overview = Awaited<ReturnType<typeof getMileageAdminOverview>>;

function readPage(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

export const loader = defineHandler(async (c) => {
  const { accountId, canManage } = await pageContext(c);
  const q = (c.req.query('q') ?? '').trim().slice(0, 100);
  const page = readPage(c.req.query('page'));
  const account = await readSelectedAccount(c);
  const emptyOverview: Overview = {
    summary: { totalMembers: 0, totalAvailable: 0, activeMembers30d: 0, totalActions: 0, queuedEvents: 0 },
    members: [],
    pagination: { total: 0, limit: SCORING_PAGE_SIZE, offset: 0 },
  };
  const { data, loadFailed } = await loadSafely(
    'scoring',
    async () => {
      const [overview, rules] = await Promise.all([
        getMileageAdminOverview({ accountId, search: q, limit: SCORING_PAGE_SIZE, offset: (page - 1) * SCORING_PAGE_SIZE }),
        listMileageRules(),
      ]);
      return { overview, rules: rules.map(serializeMileageRule) };
    },
    { overview: emptyOverview, rules: [] as ReturnType<typeof serializeMileageRule>[] },
  );
  return {
    ...data,
    loadFailed,
    q,
    page,
    pageSize: SCORING_PAGE_SIZE,
    canManage,
    accountName: account ? (account.displayName ?? account.name) : null,
  };
});

const AMOUNT_MESSAGE = '付与マイルは1以上の整数で入力してください。';

const ruleBody = z
  .object({
    id: z.string({ error: 'ルールが見つかりません。' }).min(1, { error: 'ルールが見つかりません。' }),
    isActive: z.boolean({ error: '有効か無効かを選んでください。' }).optional(),
    amount: z
      .union([z.number(), z.string()], { error: AMOUNT_MESSAGE })
      .optional()
      .transform((v, ctx) => {
        if (v === undefined) return undefined;
        const n = typeof v === 'number' ? v : v.trim() === '' ? Number.NaN : Number(v);
        if (!Number.isInteger(n) || n < 1) {
          ctx.addIssue({ code: 'custom', message: AMOUNT_MESSAGE });
          return z.NEVER;
        }
        return n;
      }),
  });

export const actions = {
  /** ルールの有効・無効と付与マイルを変える（owner・admin） */
  updateRule: defineHandler(
    pageGuard('owner', 'admin'),
    defineHandler.withValidator({ body: ruleBody })(async (_c, { body }) => {
      const row = await updateMileageRule(body.id, { isActive: body.isActive, amount: body.amount });
      if (!row) throw actionError(404, 'ルールが見つかりません。ページを再読み込みしてください。');
    }),
  ),
};
