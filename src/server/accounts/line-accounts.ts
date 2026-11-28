// line_accounts の登録・更新・削除。
import {
  accountSettings,
  affiliateLinks,
  affiliateOffers,
  bookings,
  eventBookings,
  events,
  friends,
  lineAccounts,
  menus,
  poolAccounts,
  staff,
  trafficPools,
  webinars,
} from '@schema';
import { and, asc, count, db, eq, ne, sql } from 'void/db';
import { ApiError } from '../http';
import { LineClient } from '../line';
import { jstNow } from '../time';
import { detectFollowerImportCapability } from './follower-import';
import type { LineAccountRow } from './serialize';

export const MAIN_POOL_SLUG = 'main';
export const MAIN_POOL_NAME = 'メインプール';

export async function listLineAccountRows(): Promise<LineAccountRow[]> {
  return db.select().from(lineAccounts).orderBy(asc(lineAccounts.displayOrder), asc(lineAccounts.createdAt));
}

export async function findLineAccount(id: string): Promise<LineAccountRow | null> {
  const [row] = await db.select().from(lineAccounts).where(eq(lineAccounts.id, id)).limit(1);
  return row ?? null;
}

/** 見つからなければ 404 `LINE account not found` */
export async function requireLineAccount(id: string): Promise<LineAccountRow> {
  const row = await findLineAccount(id);
  if (!row) throw new ApiError(404, 'LINE account not found');
  return row;
}

/**
 * 画面からの任意の文字列を揃える。
 * undefined は「触らない」、null と空文字は「消す」（null）、文字列は trim。文字列でない値は黙って捨てる。
 */
export function normalizeOptionalString(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * LINE ログインのチャネル ID と secret は対で設定する。片方だけだと /auth/line と /auth/callback が
 * 別のチャネルを使って友だち追加が壊れる。undefined は保存済みの値を使って判定する。
 */
export function validateLoginChannelPair(
  next: { loginChannelId?: string | null; loginChannelSecret?: string | null },
  current: Pick<LineAccountRow, 'loginChannelId' | 'loginChannelSecret'> | null,
): string | null {
  const finalId = next.loginChannelId === undefined ? (current?.loginChannelId ?? null) : next.loginChannelId;
  const finalSecret =
    next.loginChannelSecret === undefined ? (current?.loginChannelSecret ?? null) : next.loginChannelSecret;
  const idSet = finalId !== null && finalId !== '';
  const secretSet = finalSecret !== null && finalSecret !== '';
  if (idSet === secretSet) return null;
  return idSet
    ? 'loginChannelSecret must be provided when loginChannelId is set'
    : 'loginChannelId must be provided when loginChannelSecret is set';
}

/**
 * login_channel_id と liff_id はアカウントをまたいで重複させない。/auth/callback と /api/liff/config が
 * 最初の1行で引くので、重複すると別アカウントに結び付く。DB に UNIQUE は無いのでここで見る。
 */
export async function checkUniqueLoginAndLiff(
  values: { loginChannelId?: string | null; liffId?: string | null },
  excludeId: string | null,
): Promise<string | null> {
  const checks: Array<{ column: typeof lineAccounts.loginChannelId | typeof lineAccounts.liffId; value: string; label: string }> = [];
  if (values.loginChannelId) checks.push({ column: lineAccounts.loginChannelId, value: values.loginChannelId, label: 'loginChannelId' });
  if (values.liffId) checks.push({ column: lineAccounts.liffId, value: values.liffId, label: 'liffId' });
  for (const { column, value, label } of checks) {
    const where = excludeId ? and(eq(column, value), ne(lineAccounts.id, excludeId)) : eq(column, value);
    const [row] = await db.select({ id: lineAccounts.id }).from(lineAccounts).where(where).limit(1);
    if (row) return `${label} '${value}' is already assigned to another account`;
  }
  return null;
}

/** 対と重複の検査。触る項目があるときだけ現在の行を読む。失敗は ApiError */
async function validateLoginAndLiff(
  id: string,
  input: { loginChannelId?: string | null; loginChannelSecret?: string | null; liffId?: string | null },
  notFoundMessage: string,
): Promise<void> {
  const touchesLogin = input.loginChannelId !== undefined || input.loginChannelSecret !== undefined;
  if (!touchesLogin && input.liffId === undefined) return;
  const current = await findLineAccount(id);
  if (!current) throw new ApiError(404, notFoundMessage);
  // 対の検査は、要求が Login の項目に触るときだけ（LIFF だけの保存を、既存の片方だけの設定で止めない）
  if (touchesLogin) {
    const pairError = validateLoginChannelPair(input, current);
    if (pairError) throw new ApiError(400, pairError);
  }
  const dupError = await checkUniqueLoginAndLiff(input, id);
  if (dupError) throw new ApiError(409, dupError);
}

// ─── 登録 ───────────────────────────────────────────────────────────────────

export interface CreateLineAccountInput {
  channelId: string;
  name: string;
  channelAccessToken: string;
  channelSecret: string;
  loginChannelId?: unknown;
  loginChannelSecret?: unknown;
  liffId?: unknown;
  ogSiteName?: unknown;
  ogDefaultImageUrl?: unknown;
  ogDefaultDescription?: unknown;
}

function isUniqueViolation(err: unknown): boolean {
  const message = err instanceof Error ? `${err.message} ${String((err as { cause?: unknown }).cause ?? '')}` : String(err);
  return /UNIQUE constraint failed/i.test(message);
}

function isForeignKeyViolation(err: unknown): boolean {
  const message = err instanceof Error ? `${err.message} ${String((err as { cause?: unknown }).cause ?? '')}` : String(err);
  return /FOREIGN KEY constraint failed/i.test(message);
}

/**
 * アカウントを登録する。display_order は最大 + 1、is_active = 1。
 * 登録のあとに、followers/ids を使えるかの確認と、メインプールへの登録を行う（どちらも失敗しても登録は成功）。
 */
export async function createLineAccount(input: CreateLineAccountInput): Promise<LineAccountRow> {
  const loginChannelId = normalizeOptionalString(input.loginChannelId) ?? null;
  const loginChannelSecret = normalizeOptionalString(input.loginChannelSecret) ?? null;
  const liffId = normalizeOptionalString(input.liffId) ?? null;

  const pairError = validateLoginChannelPair({ loginChannelId, loginChannelSecret }, null);
  if (pairError) throw new ApiError(400, pairError);
  const dupError = await checkUniqueLoginAndLiff({ loginChannelId, liffId }, null);
  if (dupError) throw new ApiError(409, dupError);

  const id = crypto.randomUUID();
  const now = jstNow();
  try {
    await db.insert(lineAccounts).values({
      id,
      channelId: input.channelId,
      name: input.name,
      channelAccessToken: input.channelAccessToken,
      channelSecret: input.channelSecret,
      loginChannelId,
      loginChannelSecret,
      liffId,
      isActive: 1,
      // 空の表なら 0
      displayOrder: sql`(SELECT COALESCE(MAX(${lineAccounts.displayOrder}), -1) + 1 FROM ${lineAccounts})`,
      ogSiteName: normalizeOptionalString(input.ogSiteName) ?? null,
      ogDefaultImageUrl: normalizeOptionalString(input.ogDefaultImageUrl) ?? null,
      ogDefaultDescription: normalizeOptionalString(input.ogDefaultDescription) ?? null,
      createdAt: now,
      updatedAt: now,
    });
  } catch (err) {
    // 再試行する呼び出し側が「登録済み」を見分けられるよう 409 にする
    if (isUniqueViolation(err)) throw new ApiError(409, 'channelId already registered');
    throw err;
  }
  const account = (await findLineAccount(id))!;

  try {
    await detectFollowerImportCapability(new LineClient(account.channelAccessToken), account.id);
  } catch (err) {
    console.error('[line-accounts] follower import capability probe failed', err);
  }

  try {
    await enrollIntoMainPool(account.id);
  } catch (err) {
    console.error('[line-accounts] failed to auto-enroll into main pool', err);
  }
  return account;
}

/**
 * 新しいアカウントをメインプール（slug `main`）に入れる。無ければ作る。
 * 無効な `main` が残っていれば、それを有効に戻してから入れる（新規作成は slug の UNIQUE で失敗する）。
 */
export async function enrollIntoMainPool(lineAccountId: string): Promise<void> {
  const now = jstNow();
  const [main] = await db.select().from(trafficPools).where(eq(trafficPools.slug, MAIN_POOL_SLUG)).limit(1);
  if (!main) {
    const poolId = crypto.randomUUID();
    await db.batch([
      db.insert(trafficPools).values({
        id: poolId,
        slug: MAIN_POOL_SLUG,
        name: MAIN_POOL_NAME,
        activeAccountId: lineAccountId,
        isActive: 1,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(poolAccounts).values({ id: crypto.randomUUID(), poolId, lineAccountId, isActive: 1, createdAt: now }).onConflictDoNothing(),
    ]);
    console.log('[line-accounts] created main pool (first-account bootstrap)');
    return;
  }
  if (main.isActive !== 1) {
    await db.update(trafficPools).set({ isActive: 1, updatedAt: now }).where(eq(trafficPools.id, main.id));
    console.warn(`[line-accounts] reactivated inactive main pool ${main.id}`);
  }
  await db
    .insert(poolAccounts)
    .values({ id: crypto.randomUUID(), poolId: main.id, lineAccountId, isActive: 1, createdAt: now })
    .onConflictDoNothing();
}

// ─── 更新 ───────────────────────────────────────────────────────────────────

export interface UpdateLineAccountInput {
  name?: string;
  channelAccessToken?: string;
  channelSecret?: string;
  isActive?: boolean;
  country?: unknown;
  role?: unknown;
  loginChannelId?: unknown;
  loginChannelSecret?: unknown;
  liffId?: unknown;
  ogSiteName?: unknown;
  ogDefaultImageUrl?: unknown;
  ogDefaultDescription?: unknown;
}

type LineAccountUpdate = Partial<typeof lineAccounts.$inferInsert>;

function buildUpdate(input: UpdateLineAccountInput): LineAccountUpdate {
  const set: LineAccountUpdate = {};
  if (input.name !== undefined) set.name = input.name;
  if (input.channelAccessToken !== undefined) set.channelAccessToken = input.channelAccessToken;
  if (input.channelSecret !== undefined) set.channelSecret = input.channelSecret;
  if (input.isActive !== undefined) set.isActive = input.isActive ? 1 : 0;
  const optional = {
    country: normalizeOptionalString(input.country),
    role: normalizeOptionalString(input.role),
    loginChannelId: normalizeOptionalString(input.loginChannelId),
    loginChannelSecret: normalizeOptionalString(input.loginChannelSecret),
    liffId: normalizeOptionalString(input.liffId),
    ogSiteName: normalizeOptionalString(input.ogSiteName),
    ogDefaultImageUrl: normalizeOptionalString(input.ogDefaultImageUrl),
    ogDefaultDescription: normalizeOptionalString(input.ogDefaultDescription),
  };
  for (const [key, value] of Object.entries(optional) as Array<[keyof typeof optional, string | null | undefined]>) {
    if (value !== undefined) set[key] = value;
  }
  return set;
}

async function applyUpdate(id: string, set: LineAccountUpdate): Promise<LineAccountRow | null> {
  if (Object.keys(set).length === 0) return findLineAccount(id);
  const [row] = await db
    .update(lineAccounts)
    .set({ ...set, updatedAt: jstNow() })
    .where(eq(lineAccounts.id, id))
    .returning();
  return row ?? null;
}

/**
 * PATCH（owner・admin）。メタ情報と Login・LIFF・OGP の部分更新。チャネルのトークンと secret は受けない。
 * 全部を 1 回の UPDATE で書く。404 の文は line-harness-oss と同じく、`name` を送ったときだけ `LINE account not found`。
 */
export async function patchLineAccount(
  id: string,
  input: Omit<UpdateLineAccountInput, 'channelAccessToken' | 'channelSecret'>,
): Promise<LineAccountRow> {
  const set = buildUpdate({ ...input, channelAccessToken: undefined, channelSecret: undefined });
  await validateLoginAndLiff(id, set, 'not found');
  const updated = await applyUpdate(id, set);
  if (!updated) throw new ApiError(404, input.name === undefined && Object.keys(set).length > 0 ? 'not found' : 'LINE account not found');
  return updated;
}

/**
 * PUT（owner）。名前は PUT だが部分更新。トークンと secret の差し替えを含む。
 * `channel_id` は変えられない（送っても無視する）。空の本文なら今の行を返す。
 */
export async function putLineAccount(id: string, input: UpdateLineAccountInput): Promise<LineAccountRow> {
  const set = buildUpdate(input);
  await validateLoginAndLiff(id, set, 'LINE account not found');
  const updated = await applyUpdate(id, set);
  if (!updated) throw new ApiError(404, 'LINE account not found');
  return updated;
}

/** 表示順をまとめて変える。1 件でも失敗すれば全部戻る（D1 の batch） */
export async function updateLineAccountOrder(ordered: Array<{ id: string; displayOrder: number }>): Promise<void> {
  const now = jstNow();
  const [first, ...rest] = ordered.map(({ id, displayOrder }) =>
    db.update(lineAccounts).set({ displayOrder, updatedAt: now }).where(eq(lineAccounts.id, id)),
  );
  if (first) await db.batch([first, ...rest]);
}

// ─── 削除 ───────────────────────────────────────────────────────────────────

/** 削除を止める参照（ON DELETE の指定が無い外部キー）。pool_accounts と rich_menu_groups は CASCADE で消える */
const BLOCKING_REFERENCES = [
  { label: 'friends', table: friends, column: friends.lineAccountId },
  { label: 'bookings', table: bookings, column: bookings.lineAccountId },
  { label: 'event_bookings', table: eventBookings, column: eventBookings.lineAccountId },
  { label: 'events', table: events, column: events.lineAccountId },
  { label: 'menus', table: menus, column: menus.lineAccountId },
  { label: 'staff', table: staff, column: staff.lineAccountId },
  { label: 'affiliate_links', table: affiliateLinks, column: affiliateLinks.lineAccountId },
  { label: 'affiliate_offers', table: affiliateOffers, column: affiliateOffers.lineAccountId },
  { label: 'webinars', table: webinars, column: webinars.accountId },
] as const;

export interface DeleteBlocker {
  table: string;
  count: number;
}

/**
 * アカウントを消す。存在しなくても成功。外部キーの誤りを理由の分からない 500 にしないため、次のとおりにする。
 * - プールの稼働中アカウント（traffic_pools.active_account_id）は、同じプールの別の有効なアカウントへ付け替える。
 *   付け替え先が無いプールは削除を止める
 * - 友だち・予約・イベント・メニュー・予約スタッフ・アフィリエイト・ウェビナーが参照していれば消さない。
 *   何件あるかを 409 の文に入れ、無効化を勧める（友だちの履歴を消さないため）
 * - このアカウントの account_settings（外部キーが無い）も一緒に消す
 */
export async function deleteLineAccount(id: string): Promise<void> {
  const account = await findLineAccount(id);
  if (!account) return;

  const blockers: DeleteBlocker[] = [];
  for (const ref of BLOCKING_REFERENCES) {
    const [row] = await db.select({ n: count() }).from(ref.table).where(eq(ref.column, id));
    if (row && row.n > 0) blockers.push({ table: ref.label, count: row.n });
  }

  const pools = await db.select({ id: trafficPools.id }).from(trafficPools).where(eq(trafficPools.activeAccountId, id));
  const reassignments: Array<{ poolId: string; nextAccountId: string }> = [];
  let stuckPools = 0;
  for (const pool of pools) {
    const [next] = await db
      .select({ lineAccountId: poolAccounts.lineAccountId })
      .from(poolAccounts)
      .innerJoin(lineAccounts, eq(lineAccounts.id, poolAccounts.lineAccountId))
      .where(
        and(
          eq(poolAccounts.poolId, pool.id),
          eq(poolAccounts.isActive, 1),
          eq(lineAccounts.isActive, 1),
          ne(poolAccounts.lineAccountId, id),
        ),
      )
      .orderBy(asc(poolAccounts.createdAt))
      .limit(1);
    if (next) reassignments.push({ poolId: pool.id, nextAccountId: next.lineAccountId });
    else stuckPools += 1;
  }
  if (stuckPools > 0) blockers.push({ table: 'traffic_pools', count: stuckPools });
  if (blockers.length > 0) throw new ApiError(409, deleteBlockedMessage(blockers));

  const now = jstNow();
  const statements = [
    ...reassignments.map(({ poolId, nextAccountId }) =>
      db.update(trafficPools).set({ activeAccountId: nextAccountId, updatedAt: now }).where(eq(trafficPools.id, poolId)),
    ),
    db.delete(accountSettings).where(eq(accountSettings.lineAccountId, id)),
    db.delete(lineAccounts).where(eq(lineAccounts.id, id)),
  ];
  try {
    const [first, ...rest] = statements;
    await db.batch([first!, ...rest]);
  } catch (err) {
    // 確かめてから消すまでの間に参照が増えた場合
    if (isForeignKeyViolation(err)) throw new ApiError(409, deleteBlockedMessage([]));
    throw err;
  }
}

function deleteBlockedMessage(blockers: DeleteBlocker[]): string {
  const detail = blockers.map((b) => `${b.table} ${b.count}件`).join('、');
  return `このアカウントは他のデータから参照されているため削除できません${detail ? `（${detail}）` : ''}。削除の代わりに無効にしてください`;
}
