// 流入プール。
// `/auth/line`・`/r/:ref` のアカウントの振り分けもここを使う（getActiveTrafficPoolBySlug・getRandomPoolAccount・countPoolAccounts）。
import { lineAccounts, poolAccounts, trafficPools } from '@schema';
import { and, asc, count, db, desc, eq, sql } from 'void/db';
import { ApiError } from '../http';
import { jstNow } from '../time';

export type TrafficPoolRow = typeof trafficPools.$inferSelect;
export type PoolAccountRow = typeof poolAccounts.$inferSelect;
type LineAccountRow = typeof lineAccounts.$inferSelect;

export const TRAFFIC_POOL_NOT_FOUND = 'Traffic pool not found';
export const POOL_SLUG_CONFLICT = 'このslugは既に使われています';

export interface TrafficPoolWithAccount extends TrafficPoolRow {
  accountName: string;
  liffId: string | null;
}

export function serializeTrafficPool(pool: TrafficPoolWithAccount) {
  return {
    id: pool.id,
    slug: pool.slug,
    name: pool.name,
    activeAccountId: pool.activeAccountId,
    accountName: pool.accountName,
    liffId: pool.liffId,
    isActive: Boolean(pool.isActive),
    createdAt: pool.createdAt,
    updatedAt: pool.updatedAt,
  };
}

/** pool_accounts の生の行（POST・PUT の応答は line-harness-oss と同じく snake_case のまま返す） */
export function rawPoolAccount(row: PoolAccountRow) {
  return {
    id: row.id,
    pool_id: row.poolId,
    line_account_id: row.lineAccountId,
    is_active: row.isActive,
    created_at: row.createdAt,
  };
}

const poolColumns = {
  id: trafficPools.id,
  slug: trafficPools.slug,
  name: trafficPools.name,
  activeAccountId: trafficPools.activeAccountId,
  isActive: trafficPools.isActive,
  createdAt: trafficPools.createdAt,
  updatedAt: trafficPools.updatedAt,
  accountName: lineAccounts.name,
  liffId: lineAccounts.liffId,
};

/** line_accounts と内部結合する（振り分け先が無いプールは出ない） */
export async function listTrafficPools(): Promise<TrafficPoolWithAccount[]> {
  return db
    .select(poolColumns)
    .from(trafficPools)
    .innerJoin(lineAccounts, eq(lineAccounts.id, trafficPools.activeAccountId))
    .orderBy(desc(trafficPools.createdAt));
}

export async function getTrafficPoolById(id: string): Promise<TrafficPoolWithAccount | null> {
  const [row] = await db
    .select(poolColumns)
    .from(trafficPools)
    .innerJoin(lineAccounts, eq(lineAccounts.id, trafficPools.activeAccountId))
    .where(eq(trafficPools.id, id))
    .limit(1);
  return row ?? null;
}

/** 有効なプールを slug で引く（`/pool/:slug`、`/auth/line?pool=`）。振り分け先のアカウントの行も返す */
export async function getActiveTrafficPoolBySlug(slug: string): Promise<(TrafficPoolRow & { activeAccount: LineAccountRow }) | null> {
  const [row] = await db
    .select({ pool: trafficPools, account: lineAccounts })
    .from(trafficPools)
    .innerJoin(lineAccounts, eq(lineAccounts.id, trafficPools.activeAccountId))
    .where(and(eq(trafficPools.slug, slug), eq(trafficPools.isActive, 1)))
    .limit(1);
  return row ? { ...row.pool, activeAccount: row.account } : null;
}

/** 有効なプールを id で引く（entry_routes.pool_id から） */
export async function getActiveTrafficPoolById(id: string): Promise<(TrafficPoolRow & { activeAccount: LineAccountRow }) | null> {
  const [row] = await db
    .select({ pool: trafficPools, account: lineAccounts })
    .from(trafficPools)
    .innerJoin(lineAccounts, eq(lineAccounts.id, trafficPools.activeAccountId))
    .where(and(eq(trafficPools.id, id), eq(trafficPools.isActive, 1)))
    .limit(1);
  return row ? { ...row.pool, activeAccount: row.account } : null;
}

/** 有効な pool_accounts からアクセスのたびにランダムで1つ */
export async function getRandomPoolAccount(poolId: string): Promise<LineAccountRow | null> {
  const [row] = await db
    .select({ account: lineAccounts })
    .from(poolAccounts)
    .innerJoin(lineAccounts, eq(lineAccounts.id, poolAccounts.lineAccountId))
    .where(and(eq(poolAccounts.poolId, poolId), eq(poolAccounts.isActive, 1)))
    .orderBy(sql`RANDOM()`)
    .limit(1);
  return row?.account ?? null;
}

/** プールの pool_accounts の行数（無効を含む）。0 なら active_account を使う移行期の扱い */
export async function countPoolAccounts(poolId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(poolAccounts).where(eq(poolAccounts.poolId, poolId));
  return row?.n ?? 0;
}

function isUniqueError(error: unknown, pattern: RegExp): boolean {
  const message = error instanceof Error ? `${error.message} ${String((error as { cause?: unknown }).cause ?? '')}` : String(error);
  return /UNIQUE/i.test(message) && pattern.test(message);
}

function isForeignKeyError(error: unknown): boolean {
  const message = error instanceof Error ? `${error.message} ${String((error as { cause?: unknown }).cause ?? '')}` : String(error);
  return /FOREIGN KEY/i.test(message);
}

/** 作り、振り分け先を最初の pool_accounts にも入れる（空のプールにしない） */
export async function createTrafficPool(input: { slug: string; name: string; activeAccountId: string }): Promise<TrafficPoolWithAccount> {
  const id = crypto.randomUUID();
  const now = jstNow();
  try {
    await db.insert(trafficPools).values({ id, slug: input.slug, name: input.name, activeAccountId: input.activeAccountId, isActive: 1, createdAt: now, updatedAt: now });
  } catch (error) {
    if (isUniqueError(error, /slug/i)) throw new ApiError(409, POOL_SLUG_CONFLICT);
    if (isForeignKeyError(error)) throw new ApiError(400, 'activeAccountId not found');
    throw error;
  }
  await db
    .insert(poolAccounts)
    .values({ id: crypto.randomUUID(), poolId: id, lineAccountId: input.activeAccountId, isActive: 1, createdAt: now })
    .onConflictDoNothing();
  const pool = await getTrafficPoolById(id);
  if (!pool) throw new ApiError(400, 'activeAccountId not found');
  return pool;
}

export async function updateTrafficPool(
  id: string,
  input: { name?: string; activeAccountId?: string; isActive?: boolean },
): Promise<TrafficPoolWithAccount | null> {
  const set: Partial<typeof trafficPools.$inferInsert> = {};
  if (input.name !== undefined) set.name = input.name;
  if (input.activeAccountId !== undefined) set.activeAccountId = input.activeAccountId;
  if (input.isActive !== undefined) set.isActive = input.isActive ? 1 : 0;
  if (Object.keys(set).length > 0) {
    set.updatedAt = jstNow();
    try {
      await db.update(trafficPools).set(set).where(eq(trafficPools.id, id));
    } catch (error) {
      if (isForeignKeyError(error)) throw new ApiError(400, 'activeAccountId not found');
      throw error;
    }
  }
  return getTrafficPoolById(id);
}

export async function deleteTrafficPool(id: string): Promise<void> {
  const existing = await getTrafficPoolById(id);
  if (!existing) throw new ApiError(404, TRAFFIC_POOL_NOT_FOUND);
  // main は /r と /auth/line の既定で、新しいアカウントも自動で入る。消すと1アカウントの導入が黙って壊れる
  if (existing.slug === 'main') throw new ApiError(400, 'main pool cannot be deleted');
  await db.delete(trafficPools).where(eq(trafficPools.id, id));
}

export interface PoolAccountView {
  id: string;
  poolId: string;
  lineAccountId: string;
  accountName: string;
  liffId: string | null;
  isActive: boolean;
  createdAt: string;
}

/** プールのアカウント。チャネルの秘密とトークンは返さない。存在しないプールでも空配列 */
export async function listPoolAccounts(poolId: string): Promise<PoolAccountView[]> {
  const rows = await db
    .select({
      id: poolAccounts.id,
      poolId: poolAccounts.poolId,
      lineAccountId: poolAccounts.lineAccountId,
      accountName: lineAccounts.name,
      liffId: lineAccounts.liffId,
      isActive: poolAccounts.isActive,
      createdAt: poolAccounts.createdAt,
    })
    .from(poolAccounts)
    .innerJoin(lineAccounts, eq(lineAccounts.id, poolAccounts.lineAccountId))
    .where(eq(poolAccounts.poolId, poolId))
    .orderBy(asc(poolAccounts.createdAt));
  return rows.map((r) => ({ ...r, isActive: Boolean(r.isActive) }));
}

export async function addPoolAccount(poolId: string, lineAccountId: string): Promise<PoolAccountRow> {
  if (!(await getTrafficPoolById(poolId))) throw new ApiError(404, TRAFFIC_POOL_NOT_FOUND);
  try {
    const [row] = await db
      .insert(poolAccounts)
      .values({ id: crypto.randomUUID(), poolId, lineAccountId, isActive: 1, createdAt: jstNow() })
      .returning();
    return row!;
  } catch (error) {
    if (isUniqueError(error, /pool_id|line_account_id/i)) throw new ApiError(409, 'Account already in this pool');
    if (isForeignKeyError(error)) throw new ApiError(400, 'lineAccountId not found');
    throw error;
  }
}

/**
 * プールのアカウントを有効・無効にする。`:accountId` は pool_accounts.id。
 * `:id`（プール）に属する行だけ変える（他は 404）
 */
export async function setPoolAccountActive(poolId: string, poolAccountId: string, isActive: boolean): Promise<PoolAccountRow | null> {
  const [row] = await db
    .update(poolAccounts)
    .set({ isActive: isActive ? 1 : 0 })
    .where(and(eq(poolAccounts.id, poolAccountId), eq(poolAccounts.poolId, poolId)))
    .returning();
  return row ?? null;
}

export async function removePoolAccount(poolId: string, poolAccountId: string): Promise<boolean> {
  const rows = await db
    .delete(poolAccounts)
    .where(and(eq(poolAccounts.id, poolAccountId), eq(poolAccounts.poolId, poolId)))
    .returning({ id: poolAccounts.id });
  return rows.length > 0;
}

/** `/pool/:slug` の行き先。`pool` と `account` の query は捨てる（プールを迂回させない） */
export function poolRedirectUrl(requestUrl: string, slug: string): string {
  const url = new URL(requestUrl);
  const params = new URLSearchParams();
  params.set('pool', slug);
  for (const [key, value] of url.searchParams) {
    if (key !== 'pool' && key !== 'account') params.set(key, value);
  }
  return `${url.origin}/auth/line?${params.toString()}`;
}
