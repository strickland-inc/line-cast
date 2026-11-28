// 流入経路。
import { entryRoutes, refTracking } from '@schema';
import { and, db, desc, eq, isNull, sql } from 'void/db';
import { z } from 'zod';
import { ApiError } from '../http';
import { jstNow } from '../time';

export type EntryRouteRow = typeof entryRoutes.$inferSelect;

export const ENTRY_ROUTE_NOT_FOUND = 'Not found';

/** 製品が配る ref（管理画面の友だち追加リンクが `/r/dashboard?account=` を使う）。流入経路には使わせない */
export const RESERVED_REF_CODES: ReadonlySet<string> = new Set(['dashboard']);

export function isReservedRef(ref: string): boolean {
  return RESERVED_REF_CODES.has(ref.toLowerCase());
}

export function reservedRefError(code: string): string {
  return `「${code}」は予約済みの ref コードです（管理画面の友だち追加リンクが使用）。別の ref コードを指定してください`;
}

export function serializeEntryRoute(row: EntryRouteRow) {
  return {
    id: row.id,
    refCode: row.refCode,
    name: row.name,
    tagId: row.tagId,
    scenarioId: row.scenarioId,
    redirectUrl: row.redirectUrl,
    poolId: row.poolId,
    introTemplateId: row.introTemplateId,
    runAccountFriendAddScenarios: row.runAccountFriendAddScenarios === 1,
    isActive: row.isActive === 1,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listEntryRoutes(): Promise<EntryRouteRow[]> {
  return db.select().from(entryRoutes).orderBy(desc(entryRoutes.createdAt));
}

export async function getEntryRouteById(id: string): Promise<EntryRouteRow | null> {
  const [row] = await db.select().from(entryRoutes).where(eq(entryRoutes.id, id)).limit(1);
  return row ?? null;
}

/** `/r/:ref`・`/auth/line`・applyRefAttribution が引く、有効な流入経路 */
export async function getActiveEntryRouteByRefCode(refCode: string): Promise<EntryRouteRow | null> {
  const [row] = await db
    .select()
    .from(entryRoutes)
    .where(and(eq(entryRoutes.refCode, refCode), eq(entryRoutes.isActive, 1)))
    .limit(1);
  return row ?? null;
}

const nullableText = z.string().nullish();

/** POST と PATCH が共通で受ける欄（zod）。必須の refCode・name はルートが確かめる */
export const entryRouteFields = {
  tagId: nullableText,
  scenarioId: nullableText,
  redirectUrl: nullableText,
  poolId: nullableText,
  introTemplateId: nullableText,
  runAccountFriendAddScenarios: z.boolean({ error: 'runAccountFriendAddScenarios must be a boolean' }).optional(),
  isActive: z.boolean({ error: 'isActive must be a boolean' }).optional(),
};

export interface EntryRouteInput {
  refCode: string;
  name: string;
  tagId?: string | null;
  scenarioId?: string | null;
  redirectUrl?: string | null;
  poolId?: string | null;
  introTemplateId?: string | null;
  runAccountFriendAddScenarios?: boolean;
  isActive?: boolean;
}

function isUniqueRefCode(error: unknown): boolean {
  const message = error instanceof Error ? `${error.message} ${String((error as { cause?: unknown }).cause ?? '')}` : String(error);
  return /UNIQUE.*ref_code/i.test(message);
}

/** UNIQUE の違反は 500 にせず 409 で返す */
export const ENTRY_ROUTE_REF_CONFLICT = 'このrefCodeは既に使われています';

/**
 * 作る。同じ ref_code で entry_route_id が NULL の過去の ref_tracking に、新しい id を埋める
 * （登録前に流入した分もファネルに数えるため）。
 */
export async function createEntryRoute(input: EntryRouteInput): Promise<EntryRouteRow> {
  const id = crypto.randomUUID();
  const now = jstNow();
  try {
    await db.insert(entryRoutes).values({
      id,
      refCode: input.refCode,
      name: input.name,
      tagId: input.tagId ?? null,
      scenarioId: input.scenarioId ?? null,
      redirectUrl: input.redirectUrl ?? null,
      poolId: input.poolId ?? null,
      introTemplateId: input.introTemplateId ?? null,
      runAccountFriendAddScenarios: input.runAccountFriendAddScenarios === false ? 0 : 1,
      isActive: input.isActive === false ? 0 : 1,
      createdAt: now,
      updatedAt: now,
    });
  } catch (error) {
    if (isUniqueRefCode(error)) throw new ApiError(409, ENTRY_ROUTE_REF_CONFLICT);
    throw error;
  }
  await db
    .update(refTracking)
    .set({ entryRouteId: id })
    .where(and(eq(refTracking.refCode, input.refCode), isNull(refTracking.entryRouteId)));
  return (await getEntryRouteById(id))!;
}

/** 渡した欄だけ変える。refCode を変えても ref_tracking の過去の行は埋め直さない。無ければ null */
export async function updateEntryRoute(id: string, input: Partial<EntryRouteInput>): Promise<EntryRouteRow | null> {
  const set: Partial<typeof entryRoutes.$inferInsert> = { updatedAt: jstNow() };
  for (const key of ['refCode', 'name', 'tagId', 'scenarioId', 'redirectUrl', 'poolId', 'introTemplateId'] as const) {
    if (input[key] !== undefined) (set as Record<string, unknown>)[key] = input[key] ?? null;
  }
  if (input.runAccountFriendAddScenarios !== undefined) set.runAccountFriendAddScenarios = input.runAccountFriendAddScenarios ? 1 : 0;
  if (input.isActive !== undefined) set.isActive = input.isActive ? 1 : 0;
  try {
    await db.update(entryRoutes).set(set).where(eq(entryRoutes.id, id));
  } catch (error) {
    if (isUniqueRefCode(error)) throw new ApiError(409, ENTRY_ROUTE_REF_CONFLICT);
    throw error;
  }
  return getEntryRouteById(id);
}

export async function deleteEntryRoute(id: string): Promise<void> {
  await db.delete(entryRoutes).where(eq(entryRoutes.id, id));
}

export interface EntryRouteFunnel {
  click_count: number;
  friend_add_count: number;
  form_submission_count: number;
  cv_count: number;
}

/**
 * 経路ごとの到達数。
 * - click_count: その経路の ref_tracking の行数（OAuth・LIFF まで進んだもの）
 * - friend_add_count: friends.ref_code が経路の ref_code の友だち（最初の流入）
 * - form_submission_count・cv_count: その友だちのフォーム送信と CV の件数
 */
export async function getEntryRouteFunnel(entryRouteId: string): Promise<EntryRouteFunnel> {
  const row = await db.get<EntryRouteFunnel>(sql`
    WITH first_touch AS (
      SELECT f.id AS friend_id
        FROM friends f
        JOIN entry_routes er ON er.ref_code = f.ref_code
       WHERE er.id = ${entryRouteId}
    )
    SELECT
      (SELECT COUNT(*) FROM ref_tracking WHERE entry_route_id = ${entryRouteId}) AS click_count,
      (SELECT COUNT(*) FROM first_touch) AS friend_add_count,
      (SELECT COUNT(*) FROM form_submissions WHERE friend_id IN (SELECT friend_id FROM first_touch)) AS form_submission_count,
      (SELECT COUNT(*) FROM conversion_events WHERE friend_id IN (SELECT friend_id FROM first_touch)) AS cv_count`);
  return row ?? { click_count: 0, friend_add_count: 0, form_submission_count: 0, cv_count: 0 };
}
