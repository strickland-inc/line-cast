// /admin/webinars。オートウェビナーの一覧。閲覧は全員。一覧はアカウントで絞らない（API と同じ）。
import { defineHandler, defineHead, type InferProps } from 'void';
import type { Href } from 'void/routes';
import { MANAGER_ROLES, pageContext, readActionBody, requireId } from '../../../src/server/delivery-admin/page';
import { requirePageStaff } from '../../../src/server/auth/page';
import { deleteWebinar, requireWebinar } from '../../../src/server/webinars';
import { listWebinarViews, runWebinar } from '../../../src/server/webinars/admin-views';

export const head = defineHead(() => ({ title: 'オートウェビナー' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const { viewer } = await pageContext(c);
  const webinars = await listWebinarViews();
  return {
    viewer,
    webinars: webinars.map((w) => ({
      id: w.id,
      title: w.title,
      slug: w.slug,
      status: w.status,
      videoPrefix: w.videoPrefix,
      durationSeconds: w.durationSeconds,
      schedule: w.schedule,
      cta: null as null,
    })),
  };
});

export const actions = {
  delete: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    const id = requireId(await readActionBody(c));
    await runWebinar(async () => {
      await requireWebinar(id);
      await deleteWebinar(id);
    }, '削除できませんでした');
    return c.redirect('/admin/webinars' as Href, 303);
  }),
};
