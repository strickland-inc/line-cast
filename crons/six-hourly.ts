// 6 時間ごとの定期実行（手順 14〜15 と、受信の重複除けの掃除）。UTC 0/6/12/18 時。
// 5 分ごとのジョブはここでは走らせない。境界の分に同じジョブが2回走るのを避ける。順序は src/server/jobs/schedule.ts。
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
