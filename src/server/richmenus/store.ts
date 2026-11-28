// rich_menu_groups・rich_menu_pages・rich_menu_areas の読み書き。
// 1 グループ = タブ切替のメニュー 1 組、1 ページ = LINE のリッチメニュー 1 個、1 領域 = ページ内のタップ範囲。
// alias は `lhx-<グループ ID の先頭 8 字>-<orderIndex>` と決まった名前にし、公開し直しても同じ名前を使う。
import { richMenuAreas, richMenuGroups, richMenuPages } from '@schema';
import { and, asc, db, desc, eq, inArray, isNull, lt, ne, or, sql } from 'void/db';
import { jstNow, toJstString } from '../time';
import type { AreaInput, CreateGroupInput, GroupMetaPatch, PageInput } from './input';

export type GroupRow = typeof richMenuGroups.$inferSelect;
export type PageRow = typeof richMenuPages.$inferSelect;
export type AreaRow = typeof richMenuAreas.$inferSelect;

export interface PageWithAreas extends PageRow {
  areas: Array<AreaRow & { parsedActionData: Record<string, unknown> }>;
}

export interface GroupWithPages extends GroupRow {
  pages: PageWithAreas[];
}

/**
 * 公開のロックの期限。公開の途中で Worker が落ちても 409 を返し続けないよう、
 * 10 分より古い publishing_at は、落ちた公開の残りとして取り直せる。
 * 1 回の公開はページ数ぶんの LINE 呼び出し（数秒）なので、10 分あれば動いている公開を奪わない。
 */
export const PUBLISH_LOCK_TTL_MS = 10 * 60_000;

export function buildAliasId(groupId: string, orderIndex: number): string {
  return `lhx-${groupId.slice(0, 8)}-${orderIndex}`;
}

// ─── 応答の形 ────────────────────────────────────────────────────────────────

export function serializeGroup(row: GroupRow) {
  return {
    id: row.id,
    accountId: row.accountId,
    name: row.name,
    chatBarText: row.chatBarText,
    size: row.size,
    defaultPageId: row.defaultPageId,
    isDefaultForAll: row.isDefaultForAll === 1,
    selected: row.selected === 1,
    status: row.status,
    publishingAt: row.publishingAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function serializeGroupWithPages(row: GroupWithPages) {
  return {
    ...serializeGroup(row),
    pages: row.pages.map((page) => ({
      id: page.id,
      orderIndex: page.orderIndex,
      name: page.name,
      aliasId: page.aliasId,
      lineRichmenuId: page.lineRichmenuId,
      imageR2Key: page.imageR2Key,
      imageContentType: page.imageContentType,
      areas: page.areas.map((area) => ({
        id: area.id,
        boundsX: area.boundsX,
        boundsY: area.boundsY,
        boundsWidth: area.boundsWidth,
        boundsHeight: area.boundsHeight,
        actionType: area.actionType,
        actionData: area.parsedActionData,
      })),
    })),
  };
}

// ─── 読む ────────────────────────────────────────────────────────────────────

export async function getGroup(id: string): Promise<GroupRow | null> {
  const [row] = await db.select().from(richMenuGroups).where(eq(richMenuGroups.id, id)).limit(1);
  return row ?? null;
}

export async function getGroupWithPages(id: string): Promise<GroupWithPages | null> {
  const group = await getGroup(id);
  if (!group) return null;
  const pages = await db
    .select()
    .from(richMenuPages)
    .where(eq(richMenuPages.groupId, id))
    .orderBy(asc(richMenuPages.orderIndex));
  if (pages.length === 0) return { ...group, pages: [] };
  // 領域は入れた順に返す（UUID の順だと、保存のたびに順が入れ替わる）
  const areas = await db
    .select()
    .from(richMenuAreas)
    .where(
      inArray(
        richMenuAreas.pageId,
        pages.map((p) => p.id),
      ),
    )
    .orderBy(sql`rowid`);
  const byPage = new Map<string, PageWithAreas['areas']>();
  for (const area of areas) {
    const list = byPage.get(area.pageId) ?? [];
    list.push({ ...area, parsedActionData: JSON.parse(area.actionData) as Record<string, unknown> });
    byPage.set(area.pageId, list);
  }
  return { ...group, pages: pages.map((page) => ({ ...page, areas: byPage.get(page.id) ?? [] })) };
}

/** アカウントのグループを更新の新しい順に。サムネイルは既定ページ（無ければ先頭ページ）の画像 */
export async function listGroups(accountId: string) {
  const groups = await db
    .select()
    .from(richMenuGroups)
    .where(eq(richMenuGroups.accountId, accountId))
    .orderBy(desc(richMenuGroups.updatedAt));
  if (groups.length === 0) return [];
  const pages = await db
    .select({ id: richMenuPages.id, groupId: richMenuPages.groupId, orderIndex: richMenuPages.orderIndex, imageR2Key: richMenuPages.imageR2Key })
    .from(richMenuPages)
    .where(
      inArray(
        richMenuPages.groupId,
        groups.map((g) => g.id),
      ),
    )
    .orderBy(asc(richMenuPages.orderIndex));
  return groups.map((group) => {
    const own = pages.filter((p) => p.groupId === group.id);
    const cover = own.find((p) => p.id === group.defaultPageId) ?? own[0];
    return { ...serializeGroup(group), thumbnailR2Key: cover?.imageR2Key ?? null };
  });
}

export async function pageBelongsToGroup(groupId: string, pageId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: richMenuPages.id })
    .from(richMenuPages)
    .where(and(eq(richMenuPages.id, pageId), eq(richMenuPages.groupId, groupId)))
    .limit(1);
  return !!row;
}

/** LINE の richMenuId を管理しているグループ（アカウント内）。無ければ null */
export async function findManagingGroup(
  accountId: string,
  lineRichMenuId: string,
): Promise<{ id: string; name: string } | null> {
  const [row] = await db
    .select({ id: richMenuGroups.id, name: richMenuGroups.name })
    .from(richMenuPages)
    .innerJoin(richMenuGroups, eq(richMenuGroups.id, richMenuPages.groupId))
    .where(and(eq(richMenuGroups.accountId, accountId), eq(richMenuPages.lineRichmenuId, lineRichMenuId)))
    .limit(1);
  return row ?? null;
}

/** アカウント内で LINE の ID が付いているページと、そのグループ */
export async function listManagedLineMenus(accountId: string) {
  return db
    .select({
      lineRichmenuId: richMenuPages.lineRichmenuId,
      pageName: richMenuPages.name,
      groupId: richMenuGroups.id,
      groupName: richMenuGroups.name,
      groupStatus: richMenuGroups.status,
    })
    .from(richMenuPages)
    .innerJoin(richMenuGroups, eq(richMenuGroups.id, richMenuPages.groupId))
    .where(and(eq(richMenuGroups.accountId, accountId), sql`${richMenuPages.lineRichmenuId} IS NOT NULL`));
}

// ─── 書く ────────────────────────────────────────────────────────────────────

interface PageRecord {
  id: string;
  orderIndex: number;
  name: string;
  imageR2Key: string | null;
  imageContentType: string | null;
  lineRichmenuId: string | null;
  createdAt: string;
  areas: AreaInput[];
}

function pageStatements(groupId: string, records: PageRecord[], now: string) {
  return records.flatMap((page) => [
    db.insert(richMenuPages).values({
      id: page.id,
      groupId,
      orderIndex: page.orderIndex,
      name: page.name,
      aliasId: buildAliasId(groupId, page.orderIndex),
      lineRichmenuId: page.lineRichmenuId,
      imageR2Key: page.imageR2Key,
      imageContentType: page.imageContentType,
      createdAt: page.createdAt,
      updatedAt: now,
    }),
    ...page.areas.map((area) =>
      db.insert(richMenuAreas).values({
        id: crypto.randomUUID(),
        pageId: page.id,
        boundsX: area.boundsX,
        boundsY: area.boundsY,
        boundsWidth: area.boundsWidth,
        boundsHeight: area.boundsHeight,
        actionType: area.actionType,
        actionData: JSON.stringify(area.actionData),
        createdAt: now,
        updatedAt: now,
      }),
    ),
  ]);
}

export interface CreateGroupOptions {
  /** 取り込みのときに使う。ID を先に決めて画像を R2 に置いてから行を作る */
  groupId?: string;
  pageIds?: string[];
  status?: 'draft' | 'published';
  /** ページごとの画像と LINE の ID（取り込み用。pages と同じ順） */
  pageExtras?: Array<{ imageR2Key?: string; imageContentType?: string; lineRichmenuId?: string }>;
}

/** グループを作る。ページの id は入力を信用せず新しくする（別グループの写しの id で主キーが衝突しないように） */
export async function createGroup(input: CreateGroupInput, options: CreateGroupOptions = {}): Promise<GroupWithPages> {
  const groupId = options.groupId ?? crypto.randomUUID();
  const now = jstNow();
  const records: PageRecord[] = input.pages.map((page, i) => ({
    id: options.pageIds?.[i] ?? crypto.randomUUID(),
    orderIndex: page.orderIndex,
    name: page.name,
    imageR2Key: options.pageExtras?.[i]?.imageR2Key ?? null,
    imageContentType: options.pageExtras?.[i]?.imageContentType ?? null,
    lineRichmenuId: options.pageExtras?.[i]?.lineRichmenuId ?? null,
    createdAt: now,
    areas: page.areas,
  }));
  const first = records.find((p) => p.orderIndex === 0) ?? records[0];
  await db.batch([
    db.insert(richMenuGroups).values({
      id: groupId,
      accountId: input.accountId,
      name: input.name,
      chatBarText: input.chatBarText,
      size: input.size,
      defaultPageId: first?.id ?? null,
      isDefaultForAll: 0,
      selected: input.selected ? 1 : 0,
      status: options.status ?? 'draft',
      createdAt: now,
      updatedAt: now,
    }),
    ...pageStatements(groupId, records, now),
  ]);
  const created = await getGroupWithPages(groupId);
  if (!created) throw new Error('failed to read back created rich menu group');
  return created;
}

export async function updateGroupMeta(id: string, patch: GroupMetaPatch): Promise<void> {
  const values: Partial<typeof richMenuGroups.$inferInsert> = {};
  if (patch.name !== undefined) values.name = patch.name;
  if (patch.chatBarText !== undefined) values.chatBarText = patch.chatBarText;
  if (patch.isDefaultForAll !== undefined) values.isDefaultForAll = patch.isDefaultForAll ? 1 : 0;
  if (patch.selected !== undefined) values.selected = patch.selected ? 1 : 0;
  if (Object.keys(values).length === 0) return;
  await db
    .update(richMenuGroups)
    .set({ ...values, updatedAt: jstNow() })
    .where(eq(richMenuGroups.id, id));
}

/**
 * ページを全部置き換える。入力の id が今のグループのページと一致すれば、そのページの画像、LINE の ID、
 * created_at を引き継ぐ（タブ切替の targetPageId が PATCH をまたいでも解決できる）。
 * UNIQUE(group_id, order_index) に当たらないよう、一度全ページを消して入れ直す（領域は cascade で消える）。
 */
export async function replacePages(groupId: string, pages: PageInput[]): Promise<void> {
  const now = jstNow();
  const existing = await db.select().from(richMenuPages).where(eq(richMenuPages.groupId, groupId));
  const byId = new Map(existing.map((p) => [p.id, p]));
  const claimed = new Set<string>();
  const records: PageRecord[] = pages.map((page) => {
    let kept = page.id ? byId.get(page.id) : undefined;
    if (kept && claimed.has(kept.id)) kept = undefined;
    if (kept) claimed.add(kept.id);
    return {
      id: kept?.id ?? crypto.randomUUID(),
      orderIndex: page.orderIndex,
      name: page.name,
      imageR2Key: kept?.imageR2Key ?? null,
      imageContentType: kept?.imageContentType ?? null,
      lineRichmenuId: kept?.lineRichmenuId ?? null,
      createdAt: kept?.createdAt ?? now,
      areas: page.areas,
    };
  });
  const first = records.find((p) => p.orderIndex === 0) ?? records[0];
  await db.batch([
    db.delete(richMenuPages).where(eq(richMenuPages.groupId, groupId)),
    ...pageStatements(groupId, records, now),
    db
      .update(richMenuGroups)
      .set({ defaultPageId: first?.id ?? null, updatedAt: now })
      .where(eq(richMenuGroups.id, groupId)),
  ]);
}

export async function deleteGroup(id: string): Promise<boolean> {
  const deleted = await db.delete(richMenuGroups).where(eq(richMenuGroups.id, id)).returning({ id: richMenuGroups.id });
  return deleted.length > 0;
}

export async function setPageImage(pageId: string, imageR2Key: string, imageContentType: string): Promise<void> {
  await db
    .update(richMenuPages)
    .set({ imageR2Key, imageContentType, updatedAt: jstNow() })
    .where(eq(richMenuPages.id, pageId));
}

export async function setPageRichMenuId(pageId: string, lineRichmenuId: string): Promise<void> {
  await db
    .update(richMenuPages)
    .set({ lineRichmenuId, updatedAt: jstNow() })
    .where(eq(richMenuPages.id, pageId));
}

/**
 * 公開のロックを取る。空いているか、期限（PUBLISH_LOCK_TTL_MS）を過ぎたロックなら取れる。
 * 条件付き UPDATE なので、同時に2つ来ても片方だけが取れる。
 * publishing_at は jstNow() の形（固定長）で書くので、文字列の大小で古さを比べられる。
 */
export async function acquirePublishLock(groupId: string, now = new Date()): Promise<boolean> {
  const staleBefore = toJstString(new Date(now.getTime() - PUBLISH_LOCK_TTL_MS));
  const locked = await db
    .update(richMenuGroups)
    .set({ publishingAt: toJstString(now) })
    .where(
      and(
        eq(richMenuGroups.id, groupId),
        or(isNull(richMenuGroups.publishingAt), lt(richMenuGroups.publishingAt, staleBefore)),
      ),
    )
    .returning({ id: richMenuGroups.id });
  return locked.length > 0;
}

/** ロックが効いているか（期限内か） */
export function isPublishLockHeld(publishingAt: string | null, now = new Date()): boolean {
  if (!publishingAt) return false;
  return publishingAt >= toJstString(new Date(now.getTime() - PUBLISH_LOCK_TTL_MS));
}

export async function releasePublishLock(groupId: string): Promise<void> {
  await db.update(richMenuGroups).set({ publishingAt: null }).where(eq(richMenuGroups.id, groupId));
}

export async function markGroupPublished(groupId: string): Promise<void> {
  await db
    .update(richMenuGroups)
    .set({ status: 'published', publishingAt: null, updatedAt: jstNow() })
    .where(eq(richMenuGroups.id, groupId));
}

/** 公開を解いた後。全ページの LINE の ID を消し、下書きに戻す（全体の既定も外れた前提） */
export async function markGroupUnpublished(groupId: string): Promise<void> {
  const now = jstNow();
  await db.batch([
    db.update(richMenuPages).set({ lineRichmenuId: null, updatedAt: now }).where(eq(richMenuPages.groupId, groupId)),
    db
      .update(richMenuGroups)
      .set({ status: 'draft', publishingAt: null, isDefaultForAll: 0, updatedAt: now })
      .where(eq(richMenuGroups.id, groupId)),
  ]);
}

/** このグループだけを、アカウントの「全員の既定」にする */
export async function markGroupDefaultForAll(groupId: string, accountId: string): Promise<void> {
  const now = jstNow();
  await db.batch([
    db
      .update(richMenuGroups)
      .set({ isDefaultForAll: 0, updatedAt: now })
      .where(and(eq(richMenuGroups.accountId, accountId), ne(richMenuGroups.id, groupId))),
    db.update(richMenuGroups).set({ isDefaultForAll: 1, updatedAt: now }).where(eq(richMenuGroups.id, groupId)),
  ]);
}
