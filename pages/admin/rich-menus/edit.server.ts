// /admin/rich-menus/edit?id=。ページ（タブ）と領域の編集、画像、LINE への登録と取り下げ、削除。
// 役割の制限は API と同じく無し（全員）。選択中のアカウントのメニューだけ扱う。
import { defineHandler, defineHead, type InferProps } from 'void';
import type { Href } from 'void/routes';
import { createStorage } from 'void/storage';
import { requirePageStaff } from '../../../src/server/auth/page';
import { actionError, pageContext, readActionBody, requireId, setActionResult } from '../../../src/server/delivery-admin/page';
import { ApiError } from '../../../src/server/http';
import { getGroupDetail, patchGroup, publishGroup, removeGroup, unpublishGroup, uploadPageImage } from '../../../src/server/richmenus';
import { requireGroupInScope, runRich } from '../../../src/server/richmenus/admin-views';
import { validatePayload, type GroupDetail, type SavePayload } from '../../../src/ui/delivery/rich-menus/model';

export const head = defineHead(() => ({ title: 'リッチメニューの編集' }));

export type Props = InferProps<typeof loader>;

type LoadState = 'ok' | 'missing-id' | 'not-found' | 'other-account';

export const loader = defineHandler(async (c) => {
  const { viewer, accountId, account } = await pageContext(c);
  const id = c.req.query('id') ?? '';
  const base = { viewer, accountId, account, id, group: null as GroupDetail | null };
  if (!id) return { ...base, state: 'missing-id' as LoadState };
  let group: GroupDetail;
  try {
    group = (await getGroupDetail(id)) as GroupDetail;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { ...base, state: 'not-found' as LoadState };
    throw error;
  }
  if (accountId && group.accountId !== accountId) return { ...base, state: 'other-account' as LoadState };
  return { ...base, state: 'ok' as LoadState, group };
});

const MAX_IMAGE = 1024 * 1024;

async function groupResult(groupId: string, extra: Record<string, unknown> = {}) {
  return { kind: 'richMenuGroup', group: await getGroupDetail(groupId), ...extra };
}

export const actions = {
  /** 下書き保存。名前、文言、初期表示、全ページと全領域。isDefaultForAll は送らず、元のまま */
  save: defineHandler(async (c) => {
    await requirePageStaff(c);
    const body = await readActionBody(c);
    const groupId = requireId(body, 'groupId');
    const group = await requireGroupInScope(c, groupId);
    const payload = body as unknown as SavePayload;
    if (!Array.isArray(payload.pages)) actionError(400, 'ページの内容が読み取れませんでした。');
    const existing = (await getGroupDetail(groupId)).pages.map((p) => p.id);
    const errors = validatePayload(
      { name: String(payload.name ?? ''), chatBarText: String(payload.chatBarText ?? ''), selected: payload.selected === true, pages: payload.pages },
      group.size,
      new Set(existing),
    );
    if (errors.length > 0) actionError(400, errors[0]!);
    await runRich(
      () => patchGroup(groupId, async () => ({ name: payload.name.trim(), chatBarText: payload.chatBarText, selected: payload.selected === true, pages: payload.pages })),
      '保存できませんでした',
    );
    setActionResult(c, await groupResult(groupId));
  }),

  /** ページの画像。PNG か JPEG、1MB まで。保存済みのページだけ */
  uploadImage: defineHandler(async (c) => {
    await requirePageStaff(c);
    const body = await readActionBody(c);
    const groupId = requireId(body, 'groupId');
    const pageId = requireId(body, 'pageId');
    await requireGroupInScope(c, groupId);
    const file = body.file;
    if (!(file instanceof File) || file.size === 0) actionError(400, '画像のファイルを選んでください。');
    if (file.type !== 'image/png' && file.type !== 'image/jpeg') actionError(400, '画像は PNG か JPEG にしてください。');
    if (file.size > MAX_IMAGE) actionError(400, '画像が 1MB を超えています。1MB 以下にしてください。');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const saved = await runRich(() => uploadPageImage(createStorage(c.env.IMAGES as R2Bucket), groupId, pageId, file.type, bytes), '画像を保存できませんでした');
    setActionResult(c, { kind: 'richMenuImage', pageId, imageR2Key: saved.imageR2Key });
  }),

  /** LINE に登録（再登録）。保存は画面が先に済ませる */
  publish: defineHandler(async (c) => {
    await requirePageStaff(c);
    const groupId = requireId(await readActionBody(c), 'groupId');
    await requireGroupInScope(c, groupId);
    await runRich(() => publishGroup(groupId, createStorage(c.env.IMAGES as R2Bucket)), 'LINE に登録できませんでした');
    setActionResult(c, await groupResult(groupId));
  }),

  /** LINE から取り下げ。警告があれば返す */
  unpublish: defineHandler(async (c) => {
    await requirePageStaff(c);
    const groupId = requireId(await readActionBody(c), 'groupId');
    await requireGroupInScope(c, groupId);
    const result = await runRich(() => unpublishGroup(groupId), '取り下げられませんでした');
    setActionResult(c, await groupResult(groupId, { warnings: result.warnings }));
  }),

  /** 全体の削除。メニュー名を打たせて照合する。登録済みは断る */
  delete: defineHandler(async (c) => {
    await requirePageStaff(c);
    const body = await readActionBody(c);
    const groupId = requireId(body, 'groupId');
    const group = await requireGroupInScope(c, groupId);
    if (group.status === 'published') actionError(409, 'LINE に登録済みのメニューは削除できません。先に「LINE から取り下げ」を押してください。');
    if (typeof body.confirmName !== 'string' || body.confirmName !== group.name) actionError(400, '入力したメニュー名が一致しません。');
    await runRich(() => removeGroup(groupId, false), '削除できませんでした');
    return c.redirect('/admin/rich-menus' as Href, 303);
  }),
};
