// 既存フォロワーの取り込み。
// cron では進めない。管理画面が step を繰り返し呼び、状態とカーソルを account_settings に置く。
// ブラウザを閉じても止まるだけで、次の step が続きから進める。
import { accountSettings, friends } from '@schema';
import { and, asc, db, eq, gt, inArray, isNull, sql } from 'void/db';
import { LineApiError, type LineClient } from '../line';
import { jstNow } from '../time';
import { getAccountSetting, setAccountSetting } from './settings';

export const FOLLOWER_IMPORT_STATE_KEY = 'follower_import_v1';

const LINE_USER_ID_PATTERN = /^U[0-9a-f]{32}$/;
const LOOKUP_CHUNK_SIZE = 90;
// friends の upsert は 1 行 5 個の bind。D1 の上限 100 個に収まるよう 1 文ずつ batch に積む
const WRITE_CHUNK_SIZE = 100;
const PROFILE_BATCH_SIZE = 25;
const PROFILE_CONCURRENCY = 5;
const LOCK_MS = 60_000;

export type FollowerImportClient = Pick<LineClient, 'getFollowerIds' | 'getProfile'>;
export type FollowerImportCapability = 'unknown' | 'available' | 'unavailable';
export type FollowerImportPhase = 'not_started' | 'importing_ids' | 'hydrating_profiles' | 'completed';

export interface FollowerImportState {
  version: 1;
  capability: FollowerImportCapability;
  phase: FollowerImportPhase;
  eligibilityCheckedAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
  cursor: string | null;
  profileCursor: string | null;
  received: number;
  imported: number;
  reactivated: number;
  claimedUnassigned: number;
  alreadyPresent: number;
  conflicts: number;
  invalid: number;
  profilesProcessed: number;
  profilesUpdated: number;
  profileErrors: number;
  lastError: string | null;
  lockToken?: string | null;
  lockUntil?: string | null;
}

export interface FollowerImportStepResult {
  state: FollowerImportState;
  busy: boolean;
}

/** 開始できない（利用可否が available でない）とき。ルートが 409 に変える */
export class FollowerImportUnavailableError extends Error {
  constructor() {
    super('FOLLOWER_IMPORT_NOT_AVAILABLE');
    this.name = 'FollowerImportUnavailableError';
  }
}

export function emptyFollowerImportState(): FollowerImportState {
  return {
    version: 1,
    capability: 'unknown',
    phase: 'not_started',
    eligibilityCheckedAt: null,
    startedAt: null,
    completedAt: null,
    updatedAt: jstNow(),
    cursor: null,
    profileCursor: null,
    received: 0,
    imported: 0,
    reactivated: 0,
    claimedUnassigned: 0,
    alreadyPresent: 0,
    conflicts: 0,
    invalid: 0,
    profilesProcessed: 0,
    profilesUpdated: 0,
    profileErrors: 0,
    lastError: null,
  };
}

function parseState(raw: string | null): FollowerImportState {
  if (!raw) return emptyFollowerImportState();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return emptyFollowerImportState();
    return { ...emptyFollowerImportState(), ...(parsed as Partial<FollowerImportState>) };
  } catch {
    return emptyFollowerImportState();
  }
}

export async function getFollowerImportState(lineAccountId: string): Promise<FollowerImportState> {
  return parseState(await getAccountSetting(lineAccountId, FOLLOWER_IMPORT_STATE_KEY));
}

async function saveState(lineAccountId: string, state: FollowerImportState): Promise<void> {
  state.updatedAt = jstNow();
  await setAccountSetting(lineAccountId, FOLLOWER_IMPORT_STATE_KEY, JSON.stringify(state));
}

/**
 * followers/ids を使えるかを 1 件だけ読んで確かめる。/v2/bot/info には種別が無いので、これが確かな方法。
 * 403 なら使えない（認証済みアカウントでない）。それ以外の失敗は unknown のまま。
 */
export async function detectFollowerImportCapability(
  client: Pick<LineClient, 'getFollowerIds'>,
  lineAccountId: string,
): Promise<FollowerImportState> {
  const state = await getFollowerImportState(lineAccountId);
  try {
    await client.getFollowerIds(1);
    state.capability = 'available';
    state.lastError = null;
  } catch (err) {
    if (err instanceof LineApiError && err.status === 403) {
      state.capability = 'unavailable';
      state.lastError = null;
    } else {
      state.capability = 'unknown';
      state.lastError = '利用可否を確認できませんでした';
    }
  }
  state.eligibilityCheckedAt = jstNow();
  await saveState(lineAccountId, state);
  return state;
}

/** 開始するか、途中で止まったものを再開する。完了したものは閉じたまま返す */
export async function startFollowerImport(lineAccountId: string): Promise<FollowerImportState> {
  const state = await getFollowerImportState(lineAccountId);
  if (state.capability !== 'available') throw new FollowerImportUnavailableError();
  if (state.phase === 'completed') return state;
  if (state.phase === 'not_started') {
    Object.assign(state, emptyFollowerImportState(), {
      capability: state.capability,
      eligibilityCheckedAt: state.eligibilityCheckedAt,
      phase: 'importing_ids',
      startedAt: jstNow(),
    } satisfies Partial<FollowerImportState>);
  }
  state.lastError = null;
  await saveState(lineAccountId, state);
  return state;
}

function chunks<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
  return result;
}

async function importIdPage(
  client: Pick<LineClient, 'getFollowerIds'>,
  lineAccountId: string,
  state: FollowerImportState,
): Promise<void> {
  const page = await client.getFollowerIds(1000, state.cursor ?? undefined);
  const receivedIds = Array.isArray(page.userIds) ? page.userIds : [];
  const validIds = [...new Set(receivedIds.filter((id) => LINE_USER_ID_PATTERN.test(id)))];
  const invalid = receivedIds.filter((id) => !LINE_USER_ID_PATTERN.test(id)).length;

  const existing = new Map<string, { lineAccountId: string | null; isFollowing: number }>();
  for (const group of chunks(validIds, LOOKUP_CHUNK_SIZE)) {
    const rows = await db
      .select({ lineUserId: friends.lineUserId, lineAccountId: friends.lineAccountId, isFollowing: friends.isFollowing })
      .from(friends)
      .where(inArray(friends.lineUserId, group));
    for (const row of rows) existing.set(row.lineUserId, row);
  }

  // 別のアカウントの友だちは奪わない（conflicts）。NULL の古い行はこのアカウントのものにする
  const writable: string[] = [];
  for (const lineUserId of validIds) {
    const row = existing.get(lineUserId);
    if (!row) {
      state.imported += 1;
      writable.push(lineUserId);
    } else if (row.lineAccountId === null) {
      state.claimedUnassigned += 1;
      writable.push(lineUserId);
    } else if (row.lineAccountId !== lineAccountId) {
      state.conflicts += 1;
    } else if (row.isFollowing === 0) {
      state.reactivated += 1;
      writable.push(lineUserId);
    } else {
      state.alreadyPresent += 1;
    }
  }

  const now = jstNow();
  for (const group of chunks(writable, WRITE_CHUNK_SIZE)) {
    const statements = group.map((lineUserId) =>
      db
        .insert(friends)
        .values({ id: crypto.randomUUID(), lineUserId, isFollowing: 1, lineAccountId, createdAt: now, updatedAt: now })
        .onConflictDoUpdate({
          target: friends.lineUserId,
          set: {
            lineAccountId: sql`COALESCE(${friends.lineAccountId}, excluded.line_account_id)`,
            isFollowing: 1,
            updatedAt: sql`excluded.updated_at`,
          },
          // 読んでから書くまでの間に別の経路が変えた行を、上の分類と食い違う形で上書きしない
          setWhere: sql`(${friends.lineAccountId} IS NULL OR ${friends.lineAccountId} = excluded.line_account_id)
            AND (${friends.lineAccountId} IS NULL OR ${friends.isFollowing} != 1)`,
        }),
    );
    const [first, ...rest] = statements;
    if (first) await db.batch([first, ...rest]);
  }

  state.received += receivedIds.length;
  state.invalid += invalid;
  state.cursor = typeof page.next === 'string' && page.next ? page.next : null;
  if (!state.cursor) state.phase = 'hydrating_profiles';
}

async function hydrateProfilePage(
  client: Pick<LineClient, 'getProfile'>,
  lineAccountId: string,
  state: FollowerImportState,
): Promise<void> {
  const batch = await db
    .select({ id: friends.id, lineUserId: friends.lineUserId })
    .from(friends)
    .where(
      and(
        eq(friends.lineAccountId, lineAccountId),
        eq(friends.isFollowing, 1),
        isNull(friends.displayName),
        gt(friends.id, state.profileCursor ?? ''),
      ),
    )
    .orderBy(asc(friends.id))
    .limit(PROFILE_BATCH_SIZE);

  for (const group of chunks(batch, PROFILE_CONCURRENCY)) {
    await Promise.all(
      group.map(async (row) => {
        try {
          const profile = await client.getProfile(row.lineUserId);
          await db
            .update(friends)
            .set({
              displayName: profile.displayName ?? null,
              pictureUrl: profile.pictureUrl ?? null,
              statusMessage: profile.statusMessage ?? null,
              updatedAt: jstNow(),
            })
            .where(eq(friends.id, row.id));
          state.profilesUpdated += 1;
        } catch {
          state.profileErrors += 1;
        }
        state.profilesProcessed += 1;
      }),
    );
  }

  const last = batch.at(-1);
  if (last) state.profileCursor = last.id;
  if (batch.length < PROFILE_BATCH_SIZE) {
    state.phase = 'completed';
    state.completedAt = jstNow();
  }
}

/**
 * 1 段だけ進める。未開始・完了なら何もしない。ロック中（60 秒）なら busy。
 * ロックは保存値そのものを条件にした UPDATE で取るので、同時の step は片方だけが進む。
 */
export async function processFollowerImportStep(
  client: FollowerImportClient,
  lineAccountId: string,
): Promise<FollowerImportStepResult> {
  const oldRaw = await getAccountSetting(lineAccountId, FOLLOWER_IMPORT_STATE_KEY);
  let state = parseState(oldRaw);
  if (state.phase === 'not_started' || state.phase === 'completed') return { state, busy: false };

  const nowMs = Date.now();
  if (state.lockUntil && new Date(state.lockUntil).getTime() > nowMs) return { state, busy: true };
  if (!oldRaw) return { state, busy: true };

  const locked: FollowerImportState = {
    ...state,
    lockToken: crypto.randomUUID(),
    lockUntil: new Date(nowMs + LOCK_MS).toISOString(),
    updatedAt: jstNow(),
  };
  const claimed = await db
    .update(accountSettings)
    .set({ value: JSON.stringify(locked), updatedAt: locked.updatedAt })
    .where(
      and(
        eq(accountSettings.lineAccountId, lineAccountId),
        eq(accountSettings.key, FOLLOWER_IMPORT_STATE_KEY),
        eq(accountSettings.value, oldRaw),
      ),
    )
    .returning({ id: accountSettings.id });
  if (claimed.length === 0) return { state, busy: true };
  state = locked;

  try {
    if (state.phase === 'importing_ids') await importIdPage(client, lineAccountId, state);
    else if (state.phase === 'hydrating_profiles') await hydrateProfilePage(client, lineAccountId, state);
    state.lastError = null;
  } catch (err) {
    state.lastError = err instanceof Error ? err.message : '移行処理に失敗しました';
  } finally {
    state.lockToken = null;
    state.lockUntil = null;
    await saveState(lineAccountId, state);
  }
  return { state, busy: false };
}
