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
  skipped?: boolean;
  error?: unknown;
  ms: number;
}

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

export async function runTick(ctx: JobContext, jobs: TickJobs = defaultTickJobs): Promise<JobRun[]> {
  const runs: JobRun[] = [];
  const run = (name: keyof TickJobs) => () => runJob(ctx, runs, name, () => jobs[name](ctx));

  await Promise.all([run('recoverStalledBroadcasts')(), run('recoverStuckDeliveries')()]);
  await run('refreshLineAccessTokens')();
  await run('processDueReminders')();
  await run('processDueEventReminders')();
  await run('processDueMeetConsultationReminders')();
  await run('processWebinarReminders')();
  await run('processWebinarFollowups')();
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
  await run('processInsightFetch')();
  return runs;
}

export interface SixHourlyOptions {
  retentionBucket?: RetentionBucket | null;
}

export async function runSixHourly(
  ctx: JobContext,
  options: SixHourlyOptions = {},
  jobs: SixHourlyJobs = defaultSixHourlyJobs,
): Promise<JobRun[]> {
  const runs: JobRun[] = [];
  const run = (name: keyof SixHourlyJobs, job: () => Promise<unknown>) => runJob(ctx, runs, name, job);

  await run('enqueueFollowingMileageMilestones', () => jobs.enqueueFollowingMileageMilestones(ctx));
  await run('runExpirer', () => jobs.runExpirer(ctx));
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
  await run('pruneWebhookEvents', () => jobs.pruneWebhookEvents(ctx));
  await run('pruneIncomingWebhookReplays', () => jobs.pruneIncomingWebhookReplays(ctx));
  return runs;
}

export function throwIfFailed(label: string, runs: JobRun[]): void {
  const failed = runs.filter((r) => !r.ok);
  if (failed.length === 0) return;
  throw new AggregateError(
    failed.map((r) => r.error),
    `[cron] ${label}: ${failed.length} job(s) failed: ${failed.map((r) => r.name).join(', ')}`,
  );
}
