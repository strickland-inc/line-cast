// /admin/webinars/edit?id=&tab=。ウェビナー1件の分析と設定。タブは概要・分析、配信設定、CTA・フォーム、コメント演出。
// 設定の保存、削除、動画のアップロードは owner・admin。CTA とコメントの保存も owner・admin。分析の閲覧は全員（API と同じ）。
import { defineHandler, defineHead, type InferProps } from 'void';
import type { Href } from 'void/routes';
import { MANAGER_ROLES, actionError, pageContext, readActionBody, requireId, setActionResult } from '../../../src/server/delivery-admin/page';
import { requirePageStaff } from '../../../src/server/auth/page';
import { deleteWebinar, requireWebinar } from '../../../src/server/webinars';
import {
  loadWebinarEdit,
  publishWebinarRevision,
  readCtaSetting,
  runWebinar,
  saveComments,
  saveCtas,
  updateWebinarFromInput,
  uploadWebinarFile,
} from '../../../src/server/webinars/admin-views';

export const head = defineHead(() => ({ title: 'ウェビナーの分析と設定' }));

export type Props = InferProps<typeof loader>;

export const TABS = ['analytics', 'settings', 'ctas', 'comments'] as const;

export const loader = defineHandler(async (c) => {
  const { viewer } = await pageContext(c);
  const requested = c.req.query('tab');
  const tab = TABS.find((t) => t === requested) ?? 'analytics';
  const empty = { viewer, tab, problem: null as null | 'missing-id' | 'not-found', webinar: null, analytics: null, userComments: null, ctas: null, comments: null, forms: null, ctaSetting: null };
  const id = c.req.query('id');
  if (!id) return { ...empty, problem: 'missing-id' as const };
  let data;
  try {
    data = await loadWebinarEdit(id);
  } catch {
    return { ...empty, problem: 'not-found' as const };
  }
  const { webinar, ...rest } = data;
  return {
    ...empty,
    problem: null,
    webinar: { id: webinar.id, title: webinar.title, slug: webinar.slug, status: webinar.status, videoPrefix: webinar.videoPrefix, durationSeconds: webinar.durationSeconds, schedule: webinar.schedule },
    ctaSetting: readCtaSetting(webinar.cta),
    ...rest,
  };
});

function bucket(c: { env: unknown }): R2Bucket {
  return (c.env as { IMAGES: R2Bucket }).IMAGES;
}

export const actions = {
  save: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    const body = await readActionBody(c);
    await updateWebinarFromInput(requireId(body), body);
    return c.redirect('/admin/webinars' as Href, 303);
  }),

  delete: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    const id = requireId(await readActionBody(c));
    await runWebinar(async () => {
      await requireWebinar(id);
      await deleteWebinar(id);
    }, '削除できませんでした');
    return c.redirect('/admin/webinars' as Href, 303);
  }),

  saveCtas: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    const body = await readActionBody(c);
    await saveCtas(requireId(body), body.ctas);
  }),

  saveComments: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    const body = await readActionBody(c);
    await saveComments(requireId(body), body.comments);
  }),

  /** HLS のファイルを 1 つ置く（multipart: id, revision, path, file） */
  uploadAsset: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    const body = await readActionBody(c);
    const file = body.file;
    if (!(file instanceof File) || file.size === 0) actionError(400, 'アップロードするファイルを選んでください。');
    const path = typeof body.path === 'string' ? body.path : '';
    if (!path) actionError(400, 'ファイルの場所が指定されていません。');
    const revision = typeof body.revision === 'string' ? body.revision : '';
    const out = await uploadWebinarFile(bucket(c), { webinarId: requireId(body), revision, path, file });
    setActionResult(c, { kind: 'asset', key: out.key });
  }),

  publishVideo: defineHandler(async (c) => {
    await requirePageStaff(c, ...MANAGER_ROLES);
    const body = await readActionBody(c);
    const out = await publishWebinarRevision(bucket(c), {
      webinarId: requireId(body),
      revision: typeof body.revision === 'string' ? body.revision : '',
      durationMinutes: Number(body.durationMinutes),
    });
    setActionResult(c, { kind: 'video', ...out });
  }),
};
