// /admin/duplicates。複数のアカウントに重複している友だちの数と、配信コストの浪費額。
// 全アカウントを横断して数える画面（見出しでそう示す）。集計は5分間メモリに持ち、「再計算」で取り直す。
import { defineHandler, defineHead, type InferProps } from 'void';
import { actionError, loadSafely, pageContext, pageGuard } from '../../../src/server/analytics/page';
import { computeDuplicatesStats, type DuplicatesStats } from '../../../src/server/users';

export const head = defineHead(() => ({ title: '重複検出' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  await pageContext(c);
  const { data, loadFailed } = await loadSafely('duplicates', () => computeDuplicatesStats(), null as DuplicatesStats | null);
  return { stats: data, loadFailed, nowMs: Date.now() };
});

export const actions = {
  /**
   * 集計を取り直す。失敗したら 409 の文を返す（4xx は画面の呼び出し元に戻るので、前回の数字を出したまま失敗を知らせられる）。
   */
  refresh: defineHandler(pageGuard(), async () => {
    try {
      await computeDuplicatesStats({ forceRefresh: true });
    } catch (error) {
      console.error('[admin:duplicates] refresh failed', error);
      throw actionError(409, '集計の取得に失敗しました。しばらくしてから、もう一度お試しください。');
    }
  }),
};
