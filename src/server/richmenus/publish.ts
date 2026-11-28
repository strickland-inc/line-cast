// グループの公開・解除・一括適用
// LINE のリッチメニューは作り直すしかないので、alias を新しいメニューへ張り替えることで「更新」を表す。
import { friendTags, friends } from '@schema';
import { and, db, eq } from 'void/db';
import { ApiError } from '../http';
import type { RichMenuObject } from '../line';
import { RICH_MENU_DIMENSIONS } from './image';
import { RichMenuLine, richMenuLineForAccount } from './line';
import {
  acquirePublishLock,
  buildAliasId,
  getGroupWithPages,
  isPublishLockHeld,
  markGroupDefaultForAll,
  markGroupPublished,
  markGroupUnpublished,
  releasePublishLock,
  setPageRichMenuId,
  type GroupWithPages,
  type PageWithAreas,
} from './store';

/** R2 の IMAGES のうち、使う範囲 */
export type ImageBucket = Pick<R2Bucket, 'get' | 'put'>;

/** LINE の bulk link は 1 回 500 人まで */
export const BULK_LINK_CHUNK = 500;

/** タブ切替の行き先（targetPageId）を alias に置き換えた、LINE に送る areas */
export function lineAreasFor(page: PageWithAreas, group: GroupWithPages): RichMenuObject['areas'] {
  const aliasByPageId = new Map(group.pages.map((p) => [p.id, buildAliasId(group.id, p.orderIndex)]));
  return page.areas.map((area) => {
    const bounds = { x: area.boundsX, y: area.boundsY, width: area.boundsWidth, height: area.boundsHeight };
    if (area.actionType !== 'richmenuswitch') {
      return { bounds, action: { type: area.actionType, ...area.parsedActionData } as RichMenuObject['areas'][number]['action'] };
    }
    const targetPageId = area.parsedActionData.targetPageId as string | undefined;
    if (!targetPageId) throw new Error(`richmenuswitch action missing targetPageId on page ${page.id}`);
    const alias = aliasByPageId.get(targetPageId);
    if (!alias) throw new Error(`richmenuswitch target page ${targetPageId} not found in group ${group.id}`);
    return { bounds, action: { type: 'richmenuswitch', richMenuAliasId: alias, data: `switch-to-${targetPageId}` } };
  });
}

async function readImage(bucket: ImageBucket, key: string): Promise<Uint8Array> {
  const object = await bucket.get(key);
  if (!object) throw new Error(`R2 image missing: ${key}`);
  return new Uint8Array(await object.arrayBuffer());
}

/**
 * グループを LINE に公開する。ページごとに:
 * 1. メニューを作る 2. R2 の画像を上げる 3. alias を消して作り直す 4. 古いメニューを消す（失敗は無視）
 * 5. D1 の line_richmenu_id をそのページの分だけ書く
 * D1 はページごとに書く。全ページが済んでからまとめて書くと、途中の失敗で LINE は新しいメニューなのに
 * D1 は消えた古い ID のまま残る。
 */
async function publishPages(group: GroupWithPages, line: RichMenuLine, bucket: ImageBucket) {
  const size = RICH_MENU_DIMENSIONS[group.size];
  const pages = [...group.pages].sort((a, b) => a.orderIndex - b.orderIndex);
  // タブ切替の行き先は、どのページも作る前に全部確かめる
  const areasByPage = new Map(pages.map((page) => [page.id, lineAreasFor(page, group)]));
  const results: Array<{ pageId: string; newRichMenuId: string }> = [];

  for (const page of pages) {
    if (!page.imageR2Key || !page.imageContentType) throw new Error(`page ${page.id} (${page.name}) has no image`);
    const { richMenuId } = await line.createRichMenu({
      size,
      selected: group.selected === 1,
      name: `${group.id.slice(0, 8)} - ${page.name}`,
      chatBarText: group.chatBarText,
      areas: areasByPage.get(page.id)!,
    });
    await line.uploadImage(richMenuId, await readImage(bucket, page.imageR2Key), page.imageContentType);

    const aliasId = buildAliasId(group.id, page.orderIndex);
    try {
      await line.deleteAlias(aliasId);
    } catch {
      // alias の削除の失敗は、作成で分かる
    }
    await line.createAlias(aliasId, richMenuId);

    if (page.lineRichmenuId) {
      try {
        await line.deleteRichMenu(page.lineRichmenuId);
      } catch (err) {
        console.warn(`[rich-menu] old rich menu ${page.lineRichmenuId} delete failed (non-fatal)`, err);
      }
    }
    await setPageRichMenuId(page.id, richMenuId);
    results.push({ pageId: page.id, newRichMenuId: richMenuId });
  }

  if (group.isDefaultForAll === 1 && results.length > 0) {
    await line.setDefault(results[0]!.newRichMenuId);
  } else {
    // 自分のメニューが全体の既定なら外す（別のグループの既定は壊さない）。
    // ここで失敗しても新しいメニューは公開済みなので、公開は成功として扱う
    try {
      const current = await line.currentDefault();
      const own = new Set([...group.pages.map((p) => p.lineRichmenuId), ...results.map((r) => r.newRichMenuId)]);
      if (current && own.has(current)) await line.clearDefault();
    } catch (err) {
      console.warn('[rich-menu] default lookup/clear failed (non-fatal)', err);
    }
  }
  return { pages: results };
}

export async function publishGroup(groupId: string, bucket: ImageBucket) {
  const group = await getGroupWithPages(groupId);
  if (!group) throw new ApiError(404, 'not found');
  if (isPublishLockHeld(group.publishingAt)) throw new ApiError(409, 'already publishing');
  const line = await richMenuLineForAccount(group.accountId);
  if (!line) throw new ApiError(500, 'line account not found');
  if (!(await acquirePublishLock(groupId))) throw new ApiError(409, 'failed to acquire publish lock');

  try {
    const result = await publishPages(group, line, bucket);
    await markGroupPublished(groupId);
    return result;
  } catch (err) {
    await releasePublishLock(groupId);
    throw new ApiError(500, err instanceof Error ? err.message : String(err));
  }
}

/**
 * LINE から alias・メニュー・全体の既定を消して下書きに戻す。404 は成功として扱うので、何度呼んでもよい。
 * LINE 側の失敗は warnings に積んで続け、D1 は必ず下書きに戻す。
 */
export async function unpublishGroup(groupId: string) {
  const group = await getGroupWithPages(groupId);
  if (!group) throw new ApiError(404, 'not found');
  const line = await richMenuLineForAccount(group.accountId);
  if (!line) throw new ApiError(500, 'line account not found');

  const warnings: string[] = [];
  const pages: Array<{ pageId: string; clearedRichMenuId: string | null }> = [];
  const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
  for (const page of group.pages) {
    const aliasId = buildAliasId(group.id, page.orderIndex);
    try {
      await line.deleteAlias(aliasId);
    } catch (err) {
      warnings.push(`delete alias ${aliasId} failed: ${message(err)}`);
    }
    if (page.lineRichmenuId) {
      try {
        await line.deleteRichMenu(page.lineRichmenuId);
      } catch (err) {
        warnings.push(`delete richmenu ${page.lineRichmenuId} failed: ${message(err)}`);
      }
    }
    pages.push({ pageId: page.id, clearedRichMenuId: page.lineRichmenuId });
  }
  try {
    const current = await line.currentDefault();
    const own = new Set(group.pages.map((p) => p.lineRichmenuId).filter(Boolean));
    if (current && own.has(current)) await line.clearDefault();
  } catch (err) {
    warnings.push(`default lookup/clear failed (non-fatal): ${message(err)}`);
  }
  await markGroupUnpublished(groupId);
  return { pages, warnings };
}

/** そのアカウントでフォロー中の友だちの LINE ユーザー ID。tagId があればそのタグの友だちだけ */
export async function followingLineUserIds(accountId: string, tagId: string | null): Promise<string[]> {
  const where = and(eq(friends.lineAccountId, accountId), eq(friends.isFollowing, 1));
  const rows = tagId
    ? await db
        .selectDistinct({ lineUserId: friends.lineUserId })
        .from(friends)
        .innerJoin(friendTags, eq(friendTags.friendId, friends.id))
        .where(and(where, eq(friendTags.tagId, tagId)))
    : await db.select({ lineUserId: friends.lineUserId }).from(friends).where(where);
  return rows.map((r) => r.lineUserId);
}

export type ApplyMode = 'bulk-link' | 'set-default';

/**
 * 公開済みのグループの既定ページ（無ければ先頭ページ）のメニューを、
 * - bulk-link: タグの友だち（tagId が null ならアカウントの全フォロワー）へ 500 人ずつ割り当てる
 * - set-default: アカウントの「全員の既定」にし、同じアカウントのほかのグループの is_default_for_all を外す
 * 途中のチャンクで失敗したら 500 にする。済んだ分は戻さない。
 */
export async function applyGroup(groupId: string, mode: ApplyMode, tagId: string | null) {
  const group = await getGroupWithPages(groupId);
  if (!group) throw new ApiError(404, 'not found');
  if (group.status !== 'published') throw new ApiError(400, 'group must be published before applying to friends');
  const target =
    group.pages.find((p) => p.id === group.defaultPageId) ?? [...group.pages].sort((a, b) => a.orderIndex - b.orderIndex)[0];
  if (!target?.lineRichmenuId) throw new ApiError(400, 'no published rich menu found for default page');
  const line = await richMenuLineForAccount(group.accountId);
  if (!line) throw new ApiError(500, 'line account not found');
  const richMenuId = target.lineRichmenuId;

  try {
    if (mode === 'set-default') {
      await line.setDefault(richMenuId);
      await markGroupDefaultForAll(groupId, group.accountId);
      return { mode: 'set-default' as const, total: 0, chunks: 0, message: '全員のデフォルトに設定しました' };
    }

    const userIds = await followingLineUserIds(group.accountId, tagId);
    if (userIds.length === 0) return { chunks: 0, total: 0, message: 'no matching followers' };
    let chunks = 0;
    for (let i = 0; i < userIds.length; i += BULK_LINK_CHUNK) {
      await line.linkBulk(richMenuId, userIds.slice(i, i + BULK_LINK_CHUNK));
      chunks++;
    }
    return { chunks, total: userIds.length };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(500, err instanceof Error ? err.message : String(err));
  }
}
