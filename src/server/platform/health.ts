// LINE アカウントの健全性（BAN 検知）と、友だちのアカウント移行。
import { accountHealthLogs, accountMigrations, friends, lineAccounts, messagesLog } from '@schema';
import { and, count, db, desc, eq, gte, inArray } from 'void/db';
import { LineClient } from '../line/client';
import { LineApiError } from '../line/errors';
import { ApiError } from '../http';
import { jobClientForAccount, type JobContext } from '../jobs/context';
import { jstNow, toJstString } from '../time';
import { countDeliverableAudience, getLinePlanQuotaShortfall, notifyQuotaAlert } from './quota-alert';

type RiskLevel = 'normal' | 'warning' | 'danger';
type HealthLogRow = typeof accountHealthLogs.$inferSelect;
type MigrationRow = typeof accountMigrations.$inferSelect;

/** 1 時間の送信がこれを超えたら warning */
const HIGH_VOLUME_PER_HOUR = 5000;
/** ヘルスログは最新 50 件を返す */
const HEALTH_LOG_LIMIT = 50;

// ─── ヘルスログ ─────────────────────────────────────────────────────────────

export interface AccountHealthView {
  lineAccountId: string;
  riskLevel: string;
  logs: Array<{ id: string; errorCode: number | null; errorCount: number; checkPeriod: string; riskLevel: string; createdAt: string }>;
}

/** `GET /api/accounts/:id/health` の data。記録が無ければ riskLevel は normal */
export async function getAccountHealth(lineAccountId: string): Promise<AccountHealthView> {
  const logs = await db
    .select()
    .from(accountHealthLogs)
    .where(eq(accountHealthLogs.lineAccountId, lineAccountId))
    .orderBy(desc(accountHealthLogs.createdAt))
    .limit(HEALTH_LOG_LIMIT);
  return {
    lineAccountId,
    riskLevel: logs[0]?.riskLevel ?? 'normal',
    logs: logs.map((l) => ({
      id: l.id,
      errorCode: l.errorCode,
      errorCount: l.errorCount,
      checkPeriod: l.checkPeriod,
      riskLevel: l.riskLevel,
      createdAt: l.createdAt,
    })),
  };
}

// ─── アカウント移行 ─────────────────────────────────────────────────────────

export interface MigrationView {
  id: string;
  fromAccountId: string;
  toAccountId: string;
  status: string;
  migratedCount: number;
  totalCount: number;
  createdAt: string;
  completedAt: string | null;
}

function toMigrationView(row: MigrationRow): MigrationView {
  return {
    id: row.id,
    fromAccountId: row.fromAccountId,
    toAccountId: row.toAccountId,
    status: row.status,
    migratedCount: row.migratedCount,
    totalCount: row.totalCount,
    createdAt: row.createdAt,
    completedAt: row.completedAt,
  };
}

export async function listMigrations(): Promise<MigrationView[]> {
  const rows = await db.select().from(accountMigrations).orderBy(desc(accountMigrations.createdAt));
  return rows.map(toMigrationView);
}

export async function getMigration(id: string): Promise<MigrationView | null> {
  const [row] = await db.select().from(accountMigrations).where(eq(accountMigrations.id, id)).limit(1);
  return row ? toMigrationView(row) : null;
}

/** 友だちを 1 人ずつプロフィールで確かめるときの上限（Worker の 1 回のサブリクエストの枠に収める） */
export const MIGRATION_PROFILE_CHECK_LIMIT = 500;
const FOLLOWER_PAGE_LIMIT = 1000;
const UPDATE_CHUNK = 90;

/**
 * 移行先のアカウントを友だち追加している LINE ユーザー。
 * followers/ids が使えれば全ページを読む。使えない（未認証のアカウントは 403）ときは null。
 */
async function readTargetFollowers(client: LineClient): Promise<Set<string> | null> {
  const ids = new Set<string>();
  let start: string | undefined;
  try {
    do {
      const page = await client.getFollowerIds(FOLLOWER_PAGE_LIMIT, start);
      for (const id of page.userIds) ids.add(id);
      start = page.next;
    } while (start);
  } catch (error) {
    if (error instanceof LineApiError && (error.status === 403 || error.status === 400)) return null;
    throw error;
  }
  return ids;
}

/** 1 人ずつ、移行先のトークンでプロフィールを引く。取れた（＝移行先の友だち）人だけを返す */
async function filterByProfile(client: LineClient, lineUserIds: string[]): Promise<Set<string>> {
  const following = new Set<string>();
  for (const userId of lineUserIds) {
    try {
      await client.getProfile(userId);
      following.add(userId);
    } catch (error) {
      if (!(error instanceof LineApiError && error.status === 404)) throw error;
    }
  }
  return following;
}

/**
 * 移行元のアカウントの友だちを、移行先に移す（`POST /api/accounts/:id/migrate`）。
 *
 * LINE は友だち関係をアカウント間で移せないので、ここで「移す」のは、移行先も友だち追加している人の
 * friends.line_account_id を移行先に付け替えることに限る。付け替えた人は以後、移行先のトークンで届く。
 * 移行先を追加していない人は移行元に残し、migrated_count に数えない（届かない宛先を移したことにしない）。
 *
 * - total_count は移行元の追従中の友だちの数
 * - 移行先の追従者は followers/ids で読む。使えないアカウントは、500 人までならプロフィールで 1 人ずつ確かめる。
 *   それより多いと確かめられないので、何も動かさず status='failed' にする
 * - LINE の確認が途中で失敗したら failed（付け替えはまだしていない）
 * 応答は migratedCount と completedAt を含む。status は completed か failed
 */
export async function migrateAccount(fromAccountId: string, toAccountId: string): Promise<MigrationView> {
  if (fromAccountId === toAccountId) throw new ApiError(400, 'toAccountId must be different from the source account');
  const [from] = await db.select().from(lineAccounts).where(eq(lineAccounts.id, fromAccountId)).limit(1);
  if (!from) throw new ApiError(404, 'Account not found');
  const [to] = await db.select().from(lineAccounts).where(eq(lineAccounts.id, toAccountId)).limit(1);
  if (!to || to.isActive !== 1 || !to.channelAccessToken.trim()) {
    throw new ApiError(400, 'toAccountId must be an active LINE account');
  }

  const candidates = await db
    .select({ id: friends.id, lineUserId: friends.lineUserId })
    .from(friends)
    .where(and(eq(friends.lineAccountId, fromAccountId), eq(friends.isFollowing, 1)));

  const id = crypto.randomUUID();
  await db.insert(accountMigrations).values({
    id,
    fromAccountId,
    toAccountId,
    status: 'in_progress',
    totalCount: candidates.length,
    createdAt: jstNow(),
  });

  const finish = async (status: 'completed' | 'failed', migratedCount: number): Promise<MigrationView> => {
    await db.update(accountMigrations).set({ status, migratedCount, completedAt: jstNow() }).where(eq(accountMigrations.id, id));
    return (await getMigration(id))!;
  };

  let movable: string[];
  try {
    const client = new LineClient(to.channelAccessToken);
    let following = await readTargetFollowers(client);
    if (!following) {
      if (candidates.length > MIGRATION_PROFILE_CHECK_LIMIT) {
        console.error(`[migration] ${id}: followers/ids unavailable and ${candidates.length} friends exceed the per-request check limit`);
        return finish('failed', 0);
      }
      following = await filterByProfile(client, candidates.map((f) => f.lineUserId));
    }
    movable = candidates.filter((f) => following.has(f.lineUserId)).map((f) => f.id);
  } catch (error) {
    console.error(`[migration] ${id}: could not read the target account's followers`, error);
    return finish('failed', 0);
  }

  const now = jstNow();
  for (let i = 0; i < movable.length; i += UPDATE_CHUNK) {
    await db
      .update(friends)
      .set({ lineAccountId: toAccountId, updatedAt: now })
      .where(and(inArray(friends.id, movable.slice(i, i + UPDATE_CHUNK)), eq(friends.lineAccountId, fromAccountId)));
  }
  return finish('completed', movable.length);
}

// ─── 定期のヘルスチェック ─────────────────────────────────────────────────

/**
 * 有効なアカウントごとに LINE の bot/info を叩き、危険度を account_health_logs に残す。
 * 5 分ごとの起動だけで呼ぶ（呼び分けは定期実行の側）。毎時ちょうど（分が 0）の起動では LINE プランの残量も見る。
 * 1 つのアカウントの失敗で他を止めない。
 */
export async function checkAccountHealth(ctx: JobContext): Promise<void> {
  // 毎時ちょうどの起動。分は UTC でも JST でも同じ
  const checkQuota = ctx.now.getUTCMinutes() === 0;
  const active = await db.select().from(lineAccounts).where(eq(lineAccounts.isActive, 1));
  // NULL の古い行を需要に含めるのは 1 アカウントの運用だけ（quota-alert.ts の countDeliverableAudience）
  const includeLegacyNullRows = active.length <= 1;
  for (const account of active) {
    try {
      await checkSingleAccount(ctx, account, { checkQuota, includeLegacyNullRows });
    } catch (error) {
      ctx.logger.error(`[health] check failed (account ${account.id}):`, error);
    }
  }
}

async function checkSingleAccount(
  ctx: JobContext,
  account: typeof lineAccounts.$inferSelect,
  options: { checkQuota: boolean; includeLegacyNullRows: boolean },
): Promise<void> {
  // 直近 1 時間の送信の数（全アカウントの合計）
  const oneHourAgo = toJstString(new Date(ctx.now.getTime() - 3600_000));
  const [sent] = await db
    .select({ n: count() })
    .from(messagesLog)
    .where(and(eq(messagesLog.direction, 'outgoing'), gte(messagesLog.createdAt, oneHourAgo)));
  const totalSent = sent?.n ?? 0;

  const client = jobClientForAccount(ctx, account);
  let errorCode: number | null = null;
  let errorCount = 0;
  try {
    await client.getBotInfo();
  } catch (error) {
    // LINE の応答が 2xx 以外ならその状態コード、ネットワークの失敗は 0
    errorCode = error instanceof LineApiError ? error.status : 0;
    errorCount = 1;
  }

  let riskLevel: RiskLevel = 'normal';
  if (errorCode === 403) riskLevel = 'danger';
  else if (errorCode === 429) riskLevel = 'warning';
  else if (totalSent > HIGH_VOLUME_PER_HOUR) riskLevel = 'warning';

  // bot/info が失敗しているときはトークンが死んでいて quota も失敗するだけなので見ない
  if (options.checkQuota && errorCode === null) {
    const shortfall = await getLinePlanQuotaShortfall(client, () =>
      countDeliverableAudience(account.id, options.includeLegacyNullRows),
    );
    if (shortfall) {
      if (shortfall.remaining === 0) riskLevel = 'danger';
      else if (riskLevel === 'normal') riskLevel = 'warning';
      const notified = await notifyQuotaAlert({ lineAccountId: account.id, accountName: account.name, shortfall, source: 'health-check' });
      if (notified) {
        ctx.logger.error(`[health] quota shortfall: account ${account.id} remaining ${shortfall.remaining} / audience ${shortfall.audience}`);
      }
    }
  }

  // 「チェックした記録」ではなく「状態が変わった履歴」なので、直前と同じ状態なら書かない
  const [latest] = (await db
    .select()
    .from(accountHealthLogs)
    .where(eq(accountHealthLogs.lineAccountId, account.id))
    .orderBy(desc(accountHealthLogs.createdAt))
    .limit(1)) as HealthLogRow[];
  if (latest && latest.riskLevel === riskLevel && (latest.errorCode ?? null) === errorCode) return;

  // 残量を見ない起動では、エラーコードの無い warning・danger（残量か大量送信が理由）を normal で上書きしない。
  // 上書きすると毎時 warning と normal が交互に積まれる。解除は次の毎時の起動が判断する
  if (!options.checkQuota && riskLevel === 'normal' && latest && latest.riskLevel !== 'normal' && (latest.errorCode ?? null) === null) {
    return;
  }

  const now = jstNow();
  await db.insert(accountHealthLogs).values({
    id: crypto.randomUUID(),
    lineAccountId: account.id,
    errorCode,
    errorCount,
    checkPeriod: now,
    riskLevel,
    createdAt: now,
  });
  if (riskLevel === 'danger' && errorCode === 403) {
    ctx.logger.error(`[health] possible BAN: account ${account.id} returned 403`);
  }
}
