// 5 分ごとの定期実行（手順 1〜13）。順序は src/server/jobs/schedule.ts。
import { defineScheduled } from 'void';
import { createJobContext } from '../src/server/jobs/context';
import { runTick, throwIfFailed } from '../src/server/jobs/schedule';

export const cron = '*/5 * * * *';

export default defineScheduled(async (controller) => {
  const ctx = await createJobContext({ now: new Date(controller.scheduledTime) });
  const runs = await runTick(ctx);
  throwIfFailed('tick', runs);
});
