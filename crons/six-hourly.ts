import { defineScheduled } from 'void';
import { createJobContext } from '../src/server/jobs/context';
import { runSixHourly, throwIfFailed } from '../src/server/jobs/schedule';

export const cron = '0 */6 * * *';

export default defineScheduled(async (controller, env) => {
  const ctx = await createJobContext({ now: new Date(controller.scheduledTime) });
  const retentionBucket = (env as { IMAGES?: R2Bucket }).IMAGES ?? null;
  const runs = await runSixHourly(ctx, { retentionBucket });
  throwIfFailed('six-hourly', runs);
});
