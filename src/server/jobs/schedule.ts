// 定期実行の順序。crons/tick.ts（*/5）と crons/six-hourly.ts（0 */6）から呼ぶ。
//
// 5 分ごとの起動と 6 時間ごとの起動は別のジョブを走らせる。同じジョブを両方で走らせると、
// 6 時間ごとの境界（毎時 0 分かつ 6 の倍数の時）で全ジョブが2回並行に走るため。
//
// どのジョブも、失敗は記録して次へ進む。結果は JobRun の配列で返し、
// 呼び出し側（crons/）は全部が終わったあとで、失敗があれば例外にして Cloudflare の Cron Events に残す。
// このファイルは jobs/index.ts から export しない（各ジョブの領域が jobs/context を読むので、循環させない）。
import { refreshLineAccessTokens } from '../accounts/token-refresh';
import { processDueReminders, runExpirer } from '../booking/salon-jobs';
import { processInsightFetch } from '../broadcasts/insights';
import { processQueuedBroadcasts } from '../broadcasts/queue';
import { logRetentionDays, runLogRetention, type RetentionBucket } from '../broadcasts/retention';
import { processScheduledBroadcasts, recoverStalledBroadcasts } from '../broadcasts/scheduled';
import { runEventBookingExpirer } from '../events/booking/expirer';
import { processDueEventReminders } from '../events/booking/reminders';
import { pruneWebhookEvents } from '../inbound/dedup';
import { processDueMeetConsultationReminders } from '../meet/reminders';
import { enqueueFollowingMileageMilestones } from '../mileage/milestones';
import { processPendingMileageEvents } from '../mileage/queue';
import { checkAccountHealth } from '../platform/health';
import { startBulkSendJobs } from '../platform/quota';
import { processReminderDeliveries } from '../reminders/delivery';
import { processStepDeliveries } from '../scenarios/delivery';
import { recoverStuckDeliveries } from '../scenarios/repo';
import { pruneIncomingWebhookReplays } from '../webhooks';
import { processWebinarFollowups } from '../webinars/followups';
import { processWebinarReminders } from '../webinars/notify';
import type { JobContext } from './context';

type Job = (ctx: JobContext) => Promise<unknown>;

/** 5 分ごとの起動のジョブ。*/
export interface TickJobs {
  recoverStalledBroadcasts: Job;
  recoverStuckDeliveries: Job;
  refreshLineAccessTokens: Job;
  processDueReminders: Job;
  processDueEventReminders: Job;
  processDueMeetConsultationReminders: Job;
  processWebinarReminders: Job;
  processWebinarFollowups: Job;
  processQueuedBroadcasts: Job;
  processScheduledBroadcasts: Job;
  processStepDeliveries: Job;
  processReminderDeliveries: Job;
  checkAccountHealth: Job;
  processPendingMileageEvents: Job;
  processInsightFetch: Job;
}

/** 6 時間ごとの起動のジョブ */
export interface SixHourlyJobs {
  enqueueFollowingMileageMilestones: Job;
  runExpirer: Job;
  runEventBookingExpirer: Job;
  runLogRetention: (ctx: JobContext, bucket: RetentionBucket) => Promise<unknown>;
  pruneWebhookEvents: Job;
  pruneIncomingWebhookReplays: Job;
}

export const defaultTickJobs: TickJobs = {
  recoverStalledBroadcasts,
  recoverStuckDeliveries,
  refreshLineAccessTokens,
  processDueReminders,
  processDueEventReminders,
  processDueMeetConsultationReminders,
  processWebinarReminders,
  processWebinarFollowups,
  processQueuedBroadcasts,
  processScheduledBroadcasts,
  processStepDeliveries,
  processReminderDeliveries,
  // 毎時ちょうど（ctx.now の分が 0）の起動だけ LINE プランの残量も見る（関数の中で決める）
  checkAccountHealth,
  processPendingMileageEvents: (ctx) => processPendingMileageEvents(ctx, { limit: 100 }),
  processInsightFetch,
};

export const defaultSixHourlyJobs: SixHourlyJobs = {
  enqueueFollowingMileageMilestones,
  runExpirer,
  runEventBookingExpirer,
  runLogRetention,
  pruneWebhookEvents: (ctx) => pruneWebhookEvents(ctx.now),
  pruneIncomingWebhookReplays: (ctx) => pruneIncomingWebhookReplays(ctx.now),
};

export interface JobRun {
  name: string;
  ok: boolean;
  /** 走らせなかった（条件を満たさない）とき */
  skipped?: boolean;
  error?: unknown;
  ms: number;
}

/** 1つのジョブを走らせ、失敗は記録して返す（例外を外に出さない） */
async function runJob(ctx: JobContext, runs: JobRun[], name: string, job: () => Promise<unknown>): Promise<void> {
  const started = Date.now();
  try {
    await job();
    runs.push({ name, ok: true, ms: Date.now() - started });
  } catch (error) {
    ctx.logger.error(`[cron] ${name} failed:`, error);
    runs.push({ name, ok: false, error, ms: Date.now() - started });
  }
}

/** 5 分ごとの起動 */
export async function runTick(ctx: JobContext, jobs: TickJobs = defaultTickJobs): Promise<JobRun[]> {
  const runs: JobRun[] = [];
  const run = (name: keyof TickJobs) => () => runJob(ctx, runs, name, () => jobs[name](ctx));

  // 止まった一斉配信とシナリオの復旧を、後ろの送信より先に済ませる
  await Promise.all([run('recoverStalledBroadcasts')(), run('recoverStuckDeliveries')()]);
  // 予約・ウェビナーまわりは1本ずつ
  await run('refreshLineAccessTokens')();
  await run('processDueReminders')();
  await run('processDueEventReminders')();
  await run('processDueMeetConsultationReminders')();
  await run('processWebinarReminders')();
  await run('processWebinarFollowups')();
  // 一斉配信とシナリオの3つは、自前の月間上限（QUOTA_MONTHLY_MESSAGES_MAX）があれば1本ずつ、無ければ並列。
  // 上限があるときは並列にすると、同じ tick の他のジョブの送信を数えずに上限を超えうるため。
  // 汎用リマインダ、ヘルスチェック、マイルはそれらと並列に走らせ、全部を待つ
  const bulk = startBulkSendJobs(
    [run('processQueuedBroadcasts'), run('processScheduledBroadcasts'), run('processStepDeliveries')],
    ctx.env,
  );
  await Promise.allSettled([
    ...bulk,
    run('processReminderDeliveries')(),
    run('checkAccountHealth')(),
    run('processPendingMileageEvents')(),
  ]);
  // insight は関数の中で 24 時間に1回に間引く
  await run('processInsightFetch')();
  return runs;
}

export interface SixHourlyOptions {
  /** messages_log の退避先（R2 の IMAGES）。LOG_RETENTION_DAYS があるときに要る */
  retentionBucket?: RetentionBucket | null;
}

/** 6 時間ごとの起動。マイルと期限切れの処理、ログの保持、受信の重複除けの掃除 */
export async function runSixHourly(
  ctx: JobContext,
  options: SixHourlyOptions = {},
  jobs: SixHourlyJobs = defaultSixHourlyJobs,
): Promise<JobRun[]> {
  const runs: JobRun[] = [];
  const run = (name: keyof SixHourlyJobs, job: () => Promise<unknown>) => runJob(ctx, runs, name, job);

  await run('enqueueFollowingMileageMilestones', () => jobs.enqueueFollowingMileageMilestones(ctx));
  await run('runExpirer', () => jobs.runExpirer(ctx));
  // ログの保持は LOG_RETENTION_DAYS があるときだけ
  await run('runEventBookingExpirer', () => jobs.runEventBookingExpirer(ctx));
  if (logRetentionDays(ctx.env.LOG_RETENTION_DAYS) > 0) {
    const bucket = options.retentionBucket;
    await run('runLogRetention', async () => {
      if (!bucket) throw new Error('LOG_RETENTION_DAYS is set but the IMAGES bucket is not bound');
      await jobs.runLogRetention(ctx, bucket);
    });
  } else {
    runs.push({ name: 'runLogRetention', ok: true, skipped: true, ms: 0 });
  }
  // 掃除: LINE の webhookEventId（7 日）と、受信 Webhook の古い形の署名（24 時間）
  await run('pruneWebhookEvents', () => jobs.pruneWebhookEvents(ctx));
  await run('pruneIncomingWebhookReplays', () => jobs.pruneIncomingWebhookReplays(ctx));
  return runs;
}

/** 失敗したジョブがあれば、全部が終わったあとで1つの例外にする（Cron Events に失敗として残す） */
export function throwIfFailed(label: string, runs: JobRun[]): void {
  const failed = runs.filter((r) => !r.ok);
  if (failed.length === 0) return;
  throw new AggregateError(
    failed.map((r) => r.error),
    `[cron] ${label}: ${failed.length} job(s) failed: ${failed.map((r) => r.name).join(', ')}`,
  );
}
