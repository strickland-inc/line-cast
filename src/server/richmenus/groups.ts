// リッチメニューグループの作成・更新・削除・画像。
import { ApiError } from '../http';
import { checkRichMenuImage } from './image';
import { parseCreateGroup, parsePatchGroup } from './input';
import type { ImageBucket } from './publish';
import {
  createGroup,
  deleteGroup,
  getGroup,
  getGroupWithPages,
  pageBelongsToGroup,
  replacePages,
  serializeGroupWithPages,
  setPageImage,
  updateGroupMeta,
} from './store';

export async function getGroupDetail(groupId: string) {
  const group = await getGroupWithPages(groupId);
  if (!group) throw new ApiError(404, 'not found');
  return serializeGroupWithPages(group);
}

export async function createGroupFromBody(body: unknown) {
  return serializeGroupWithPages(await createGroup(parseCreateGroup(body)));
}

/** メタ情報の部分更新と、pages があればページの全置換。LINE には反映しない（公開し直しが要る） */
export async function patchGroup(groupId: string, readBody: () => Promise<unknown>) {
  if (!(await getGroup(groupId))) throw new ApiError(404, 'not found');
  const { meta, pages } = parsePatchGroup(await readBody());
  await updateGroupMeta(groupId, meta);
  if (pages) await replacePages(groupId, pages);
  const refreshed = await getGroupWithPages(groupId);
  if (!refreshed) throw new ApiError(500, 'group disappeared after update');
  return serializeGroupWithPages(refreshed);
}

/** 公開中のグループは force が無ければ 409（LINE にメニュー・alias・既定が残るため） */
export async function removeGroup(groupId: string, force: boolean): Promise<void> {
  const group = await getGroup(groupId);
  if (!group) throw new ApiError(404, 'not found');
  if (group.status === 'published' && !force) {
    throw new ApiError(
      409,
      'group is published. Unpublish (POST /unpublish) first, or pass ?force=true to delete D1 row anyway (LINE 側に残骸が残る点に注意)',
    );
  }
  if (!(await deleteGroup(groupId))) throw new ApiError(404, 'not found');
}

export function richMenuImageKey(accountId: string, groupId: string, pageId: string, contentType: string): string {
  const ext = contentType.includes('jpeg') ? 'jpg' : 'png';
  return `rich-menus/${accountId}/${groupId}/${pageId}/${Date.now()}.${ext}`;
}

/**
 * ページの画像を R2 に置く。Content-Type は `image/png` か `image/jpeg` に完全一致（`; charset` 付きは断る）。
 * 寸法から決まる size がグループの size と違えば、公開のときに LINE が断るので先に断る。古い画像は消さない。
 */
export async function uploadPageImage(
  bucket: ImageBucket,
  groupId: string,
  pageId: string,
  contentType: string,
  bytes: Uint8Array,
) {
  if (contentType !== 'image/png' && contentType !== 'image/jpeg') {
    throw new ApiError(400, 'content-type must be image/png or image/jpeg');
  }
  if (!(await pageBelongsToGroup(groupId, pageId))) throw new ApiError(404, 'page not found in group');
  const check = checkRichMenuImage(bytes);
  if (!check.ok) throw new ApiError(400, check.error);
  const group = await getGroup(groupId);
  if (!group) throw new ApiError(404, 'group not found');
  if (check.size !== group.size) {
    throw new ApiError(400, `image size '${check.size}' does not match group size '${group.size}'`);
  }
  const key = richMenuImageKey(group.accountId, groupId, pageId, contentType);
  await bucket.put(key, bytes, { httpMetadata: { contentType } });
  await setPageImage(pageId, key, contentType);
  return { imageR2Key: key, imageContentType: contentType, size: check.size };
}
