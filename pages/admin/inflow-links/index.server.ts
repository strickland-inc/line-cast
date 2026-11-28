// /admin/inflow-links。流入経路 URL `/r/:refCode` の発行と設定、経路ごとの友だち数。
// 一覧の組み立てと絞り込みはサーバーで行い、展開する友だちの一覧は `?ref=` で loader が読む。
// 公開 URL はこの Worker 自身の origin で組む。
// 流入経路の作成・変更・削除は全員ができる。
import { HTTPException } from 'hono/http-exception';
import { defineHandler, defineHead, type InferProps } from 'void';
import { ValidationError } from 'void/handler';
import { z } from 'zod';
import {
  createEntryRoute,
  deleteEntryRoute,
  getEntryRouteById,
  isReservedRef,
  reservedRefError,
  updateEntryRoute,
} from '../../../src/server/acquisition/entry-routes';
import {
  listInflowFormOptions,
  loadInflowList,
  type InflowListView,
  type NamedOption,
  type TagOption,
} from '../../../src/server/acquisition/admin-views';
import { loadSafely, pageContext, pageGuard } from '../../../src/server/analytics/page';
import { refDetail } from '../../../src/server/liff/analytics';

export const head = defineHead(() => ({ title: 'リファラルリンク' }));

export type Props = InferProps<typeof loader>;

const EMPTY_LIST: InflowListView = {
  rows: [],
  totalRows: 0,
  totals: { totalFriends: 0, friendsWithRef: 0, friendsWithoutRef: 0, linkCount: 0 },
  pools: [],
};

export const loader = defineHandler(async (c) => {
  const { accountId } = await pageContext(c);
  const origin = new URL(c.req.url).origin;
  const ref = c.req.query('ref')?.trim() || null;
  const [list, options] = await Promise.all([
    loadSafely('inflow-links', () => loadInflowList(accountId), EMPTY_LIST),
    loadSafely('inflow-links:options', () => listInflowFormOptions(), {
      tags: [] as TagOption[],
      scenarios: [] as NamedOption[],
      templates: [] as NamedOption[],
    }),
  ]);
  // 展開した ref の友だち。選択中のアカウントの友だちだけ（アカウントを替えると別の一覧になる）
  const expanded = ref
    ? await loadSafely(
        'inflow-links:ref',
        async () => {
          const detail = await refDetail(ref, accountId ?? undefined);
          // ref_tracking を LEFT JOIN するのでクリックの回数だけ同じ友だちが並ぶ。画面では1人1行にする
          const seen = new Set<string>();
          const friends = detail.friends.filter((f) => (seen.has(f.id) ? false : (seen.add(f.id), true)));
          return { refCode: detail.refCode, friends };
        },
        { refCode: ref, friends: [] as Array<{ id: string; displayName: string | null; trackedAt: string | null }> },
      )
    : null;
  return {
    ...list.data,
    loadFailed: list.loadFailed,
    optionsFailed: options.loadFailed,
    options: options.data,
    publicBase: `${origin}/r/`,
    expanded: expanded ? { ...expanded.data, failed: expanded.loadFailed } : null,
  };
});

const REF_CODE_PATTERN = /^[^\s/?#%\\]+$/;
const nullableId = z
  .string()
  .nullish()
  .transform((v) => (v ? v : null));

const saveBody = z.object({
  /** 編集のときだけ */
  id: z.string().nullish(),
  name: z
    .string({ error: '名前を入力してください' })
    .trim()
    .min(1, { error: '名前を入力してください' })
    .max(100, { error: '名前は100文字以内で入力してください' }),
  refCode: z
    .string({ error: 'ref_code を入力してください' })
    .trim()
    .min(1, { error: 'ref_code を入力してください' })
    .max(64, { error: 'ref_code は64文字以内で入力してください' })
    .regex(REF_CODE_PATTERN, { error: 'ref_code に空白と / ? # % \\ は使えません' }),
  tagId: nullableId,
  poolId: nullableId,
  scenarioId: nullableId,
  introTemplateId: nullableId,
  runAccountFriendAddScenarios: z.boolean({ error: '並走モードの値が正しくありません' }),
});

const deleteBody = z.object({ id: z.string({ error: 'id is required' }).min(1) });

function isConflict(error: unknown): boolean {
  return error instanceof HTTPException && error.status === 409;
}

export const actions = {
  save: defineHandler(
    pageGuard(),
    defineHandler.withValidator({ body: saveBody })(async (_c, { body }) => {
      if (isReservedRef(body.refCode)) throw new ValidationError({ refCode: reservedRefError(body.refCode) });
      const fields = {
        refCode: body.refCode,
        name: body.name,
        tagId: body.tagId,
        poolId: body.poolId,
        scenarioId: body.scenarioId,
        introTemplateId: body.introTemplateId,
        runAccountFriendAddScenarios: body.runAccountFriendAddScenarios,
      };
      try {
        if (body.id) {
          // redirectUrl と isActive は画面から変えない（送らなければ元の値のまま）
          if (!(await getEntryRouteById(body.id))) {
            throw new HTTPException(404, { message: 'このリファラルリンクは見つかりません。一覧を読み込み直してください。' });
          }
          await updateEntryRoute(body.id, fields);
        } else {
          await createEntryRoute(fields);
        }
      } catch (error) {
        if (isConflict(error)) throw new ValidationError({ refCode: 'この ref_code は既に使われています。別の ref_code にしてください。' });
        throw error;
      }
    }),
  ),
  delete: defineHandler(
    pageGuard(),
    defineHandler.withValidator({ body: deleteBody })(async (_c, { body }) => {
      await deleteEntryRoute(body.id);
    }),
  ),
};

