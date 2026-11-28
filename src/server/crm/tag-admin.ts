// タグの管理 API。
// 付け外しと副作用は src/server/tags/。ここは一覧・作成・削除・マイル設定だけ。
import { tags } from '@schema';
import { asc, db, eq, sql } from 'void/db';
import { z } from 'zod';
import { ApiError } from '../http';
import { ensureDefaultMileageProgram } from '../mileage/events';
import { jstNow } from '../time';

export type AdminTagRow = typeof tags.$inferSelect;

/** 一覧と作成の応答の形 */
export function serializeAdminTag(row: AdminTagRow, friendCount?: number) {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    mileageReward: Number(row.mileageReward ?? 0),
    referralMileageReward: Number(row.referralMileageReward ?? 0),
    mileageMultiplierBps: row.mileageMultiplierBps == null ? null : Number(row.mileageMultiplierBps),
    mileageMultiplierPriority: Number(row.mileageMultiplierPriority ?? 0),
    createdAt: row.createdAt,
    ...(friendCount !== undefined ? { friendCount } : {}),
  };
}

/** 名前の昇順。`withCounts` なら friend_tags の数を付ける */
export async function listAdminTags(withCounts: boolean) {
  if (!withCounts) {
    const rows = await db.select().from(tags).orderBy(asc(tags.name));
    return rows.map((row) => serializeAdminTag(row));
  }
  const rows = await db
    .select({ tag: tags, friendCount: sql<number>`(SELECT COUNT(*) FROM friend_tags ft WHERE ft.tag_id = ${tags.id})` })
    .from(tags)
    .orderBy(asc(tags.name));
  return rows.map((r) => serializeAdminTag(r.tag, Number(r.friendCount)));
}

/** D1 と node:sqlite の例外は Drizzle が包むので、cause まで見て文言を探す */
export function sqliteErrorIncludes(error: unknown, text: string): boolean {
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth++) {
    if (current instanceof Error && current.message.includes(text)) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

export const createTagBody = z.object(
  {
    name: z.unknown().optional(),
    color: z.unknown().optional(),
  },
  { error: 'name is required' },
);

export async function createAdminTag(input: z.infer<typeof createTagBody>) {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name) throw new ApiError(400, 'name is required');
  const color = typeof input.color === 'string' ? input.color : '#3B82F6';
  try {
    const [row] = await db
      .insert(tags)
      .values({ id: crypto.randomUUID(), name, color, createdAt: jstNow() })
      .returning();
    return serializeAdminTag(row!);
  } catch (error) {
    if (sqliteErrorIncludes(error, 'UNIQUE constraint')) throw new ApiError(409, 'tag name already exists');
    throw error;
  }
}

/** 削除。friend_tags は FK の CASCADE。CASCADE の無い参照（affiliate_offers など）が残れば 409。存在しなくても成功 */
export async function deleteAdminTag(id: string): Promise<void> {
  try {
    await db.delete(tags).where(eq(tags.id, id));
  } catch (error) {
    if (sqliteErrorIncludes(error, 'FOREIGN KEY constraint')) {
      throw new ApiError(409, 'tag is referenced by other records (e.g. affiliate offers)');
    }
    throw error;
  }
}

// ─── マイルの設定 ──────────────────────────────────────────────────────────

export const tagMileageBody = z.object(
  {
    rewardMiles: z.unknown().optional(),
    referralRewardMiles: z.unknown().optional(),
    multiplierBps: z.unknown().optional(),
    multiplierPriority: z.unknown().optional(),
  },
  { error: 'Invalid JSON body' },
);

export interface TagMileageSettings {
  rewardMiles: number;
  referralRewardMiles: number;
  multiplierBps: number | null;
  multiplierPriority: number;
}

/** 省略した項目は 0（倍率は null）に戻す。部分更新ではない */
export function parseTagMileageSettings(body: z.infer<typeof tagMileageBody>): TagMileageSettings {
  const rewardMiles = Number(body.rewardMiles ?? 0);
  const referralRewardMiles = Number(body.referralRewardMiles ?? 0);
  // 省略は NaN にせず null にする
  const multiplierBps =
    body.multiplierBps === undefined || body.multiplierBps === null || body.multiplierBps === '' ? null : Number(body.multiplierBps);
  const multiplierPriority = Number(body.multiplierPriority ?? 0);
  const intIn = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;
  if (!intIn(rewardMiles, 0, 1_000_000)) {
    throw new ApiError(400, 'rewardMiles must be an integer between 0 and 1000000');
  }
  if (!intIn(referralRewardMiles, 0, 1_000_000)) {
    throw new ApiError(400, 'referralRewardMiles must be an integer between 0 and 1000000');
  }
  if (multiplierBps !== null && !intIn(multiplierBps, 1000, 100_000)) {
    throw new ApiError(400, 'multiplierBps must be null or an integer between 1000 and 100000');
  }
  if (!intIn(multiplierPriority, 0, 1000)) {
    throw new ApiError(400, 'multiplierPriority must be an integer between 0 and 1000');
  }
  return { rewardMiles, referralRewardMiles, multiplierBps, multiplierPriority };
}

/** 設定を保存し、報酬が正なら既に付いている友だちの分をキューに積む。タグが無ければ 404 */
export async function updateTagMileage(tagId: string, settings: TagMileageSettings) {
  await db
    .update(tags)
    .set({
      mileageReward: settings.rewardMiles,
      referralMileageReward: settings.referralRewardMiles,
      mileageMultiplierBps: settings.multiplierBps,
      mileageMultiplierPriority: settings.multiplierPriority,
    })
    .where(eq(tags.id, tagId));
  const [tag] = await db.select().from(tags).where(eq(tags.id, tagId)).limit(1);
  if (!tag) throw new ApiError(404, 'Not found');
  const queued =
    settings.rewardMiles > 0 || settings.referralRewardMiles > 0 ? await enqueueHistoricTagMileage(tag.id) : 0;
  return { tag: serializeAdminTag(tag), queued };
}

/**
 * 既に付いているタグの分を、マイルのキューにさかのぼって積む。
 * 行動の id と冪等キーは既存の形（`tag-event:<friend>:<tag>`、`tag:<friend>:<tag>:<assigned_at>`）にする。
 * 本番にはこの形の行が既にあるので、enqueueEngagementEvent の冪等キーに変えると同じ付与の行動が二重になる。
 * 反映済みでも台帳に付与が無い行（報酬 0 のときに処理した行）はキューを pending に戻す。
 * 返すのは積んだ数と戻した数の合計。
 */
export async function enqueueHistoricTagMileage(tagId: string): Promise<number> {
  await ensureDefaultMileageProgram();
  const now = jstNow();
  await db.run(sql`
    INSERT OR IGNORE INTO engagement_events
      (id, program_id, idempotency_key, event_type, source, source_event_id,
       actor_user_id, actor_friend_id, metadata, occurred_at, created_at)
    SELECT 'tag-event:' || ft.friend_id || ':' || ft.tag_id,
           'default', 'tag:' || ft.friend_id || ':' || ft.tag_id || ':' || ft.assigned_at,
           'tag_added', 'tag', ft.friend_id || ':' || ft.tag_id || ':' || ft.assigned_at,
           f.user_id, ft.friend_id,
           json_object('tagId', ft.tag_id, 'subjectKey', ft.tag_id, 'backfilled', 1),
           ft.assigned_at, ${now}
      FROM friend_tags ft
      JOIN friends f ON f.id = ft.friend_id
     WHERE ft.tag_id = ${tagId}`);

  const inserted = await db.run(sql`
    INSERT OR IGNORE INTO mileage_event_queue
      (engagement_event_id, status, attempts, available_at, created_at, updated_at)
    SELECT ee.id, 'pending', 0, ${now}, ${now}, ${now}
      FROM engagement_events ee
     WHERE ee.event_type = 'tag_added'
       AND ee.source = 'tag'
       AND json_extract(ee.metadata, '$.tagId') = ${tagId}`);

  const reset = await db.run(sql`
    UPDATE mileage_event_queue
       SET status = 'pending', attempts = 0, available_at = ${now},
           processing_started_at = NULL, processed_at = NULL,
           last_error = NULL, updated_at = ${now}
     WHERE engagement_event_id IN (
       SELECT ee.id
         FROM engagement_events ee
         JOIN tags t ON t.id = json_extract(ee.metadata, '$.tagId')
        WHERE ee.event_type = 'tag_added'
          AND ee.source = 'tag'
          AND t.id = ${tagId}
          AND (
            (t.mileage_reward > 0 AND NOT EXISTS (
              SELECT 1 FROM mileage_ledger ml WHERE ml.engagement_event_id = ee.id AND ml.source = 'tag'))
            OR
            (t.referral_mileage_reward > 0 AND NOT EXISTS (
              SELECT 1 FROM mileage_ledger ml WHERE ml.engagement_event_id = ee.id AND ml.source = 'tag_referral'))
          )
     )
       AND status IN ('processed', 'failed')`);
  return changes(inserted) + changes(reset);
}

/** db.run の結果の変更行数（D1 の meta.changes） */
export function changes(result: unknown): number {
  return Number((result as { meta?: { changes?: number } } | undefined)?.meta?.changes ?? 0);
}
