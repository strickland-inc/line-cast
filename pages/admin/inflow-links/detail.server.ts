// /admin/inflow-links/detail?id=<entryRouteId>。リファラルリンク1本のファネルと公開 URL。
// 選択中のアカウントでは絞らない（経路そのものの数字）。ファネルの読み込みに失敗したらファネルの欄だけを出さない。
import { defineHandler, defineHead, type InferProps } from 'void';
import { publicRefUrl } from '../../../src/server/acquisition/admin-views';
import { getEntryRouteById, getEntryRouteFunnel, serializeEntryRoute, type EntryRouteFunnel } from '../../../src/server/acquisition/entry-routes';
import { loadSafely, pageContext } from '../../../src/server/analytics/page';

export const head = defineHead<{ route: { name: string } | null }>((_c, props) => ({
  title: props?.route ? `${props.route.name}｜リファラルリンク` : 'リファラルリンクの詳細',
}));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  await pageContext(c);
  const id = c.req.query('id')?.trim() || null;
  if (!id) {
    c.status(400);
    return { state: 'missing' as const, route: null, funnel: null, publicUrl: null };
  }
  const found = await loadSafely('inflow-links:detail', async () => getEntryRouteById(id), null);
  if (found.loadFailed) {
    return { state: 'failed' as const, route: null, funnel: null, publicUrl: null };
  }
  if (!found.data) {
    c.status(404);
    return { state: 'notFound' as const, route: null, funnel: null, publicUrl: null };
  }
  const funnel = await loadSafely<EntryRouteFunnel | null>('inflow-links:funnel', () => getEntryRouteFunnel(id), null);
  return {
    state: 'ok' as const,
    route: serializeEntryRoute(found.data),
    funnel: funnel.data,
    publicUrl: publicRefUrl(c.req.url, found.data.refCode),
  };
});
