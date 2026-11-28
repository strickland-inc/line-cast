// /admin/webinars/new。ウェビナーを作る。作成は owner・admin（POST /api/webinars と同じ）。画面もその役割だけ。
import { defineHandler, defineHead, type InferProps } from 'void';
import type { Href } from 'void/routes';
import { MANAGER_ROLES, pageContext, readActionBody } from '../../../src/server/delivery-admin/page';
import { requirePageStaff } from '../../../src/server/auth/page';
import { createWebinarFromInput } from '../../../src/server/webinars/admin-views';

export const head = defineHead(() => ({ title: '新しいウェビナー' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  await pageContext(c, ...MANAGER_ROLES);
  return {};
});

export const actions = {
  create: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    const row = await createWebinarFromInput(await readActionBody(c));
    return c.redirect(`/admin/webinars/edit?id=${encodeURIComponent(row.id)}` as Href, 303);
  }),
};
