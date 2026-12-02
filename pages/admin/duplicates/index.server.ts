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
  refresh: defineHandler(pageGuard(), async () => {
    try {
      await computeDuplicatesStats({ forceRefresh: true });
    } catch (error) {
      console.error('[admin:duplicates] refresh failed', error);
      throw actionError(409, '集計の取得に失敗しました。しばらくしてから、もう一度お試しください。');
    }
  }),
};
