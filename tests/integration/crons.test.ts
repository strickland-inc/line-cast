// 定期実行の配線。順序、1つの失敗で他を止めないこと、月間上限があるときの直列、
// 6 時間ごとの起動の範囲、空の DB で既定のジョブが落ちないこと。
import { lineWebhookEvents } from '@schema';
import { describe, expect, it } from 'vite-plus/test';
import tick, { cron as tickCron } from '../../crons/tick';
import sixHourly, { cron as sixHourlyCron } from '../../crons/six-hourly';
import { resetInsightThrottle } from '../../src/server/broadcasts';
import { createJobContext, type JobContext } from '../../src/server/jobs';
import {
  defaultSixHourlyJobs,
  defaultTickJobs,
  runSixHourly,
  runTick,
  throwIfFailed,
  type SixHourlyJobs,
  type TickJobs,
} from '../../src/server/jobs/schedule';
import { lineApi, setEnv, testDb } from '../helpers';
import { MemoryR2Bucket } from '../helpers/r2';

const quietLogger = { info: () => {}, warn: () => {}, error: () => {} };

async function context(now = new Date('2026-11-26T03:05:00Z')): Promise<JobContext> {
  return createJobContext({ now, logger: quietLogger, sleep: async () => {} });
}

/** 呼ばれた順に start:<名前>・end:<名前> を残す偽のジョブ。待ちを入れて並列と直列の違いを見る */
function recorder<K extends string>(names: readonly K[], options: { fail?: K[]; delayMs?: Partial<Record<K, number>> } = {}) {
  const events: string[] = [];
  const jobs = Object.fromEntries(
    names.map((name) => [
      name,
      async () => {
        events.push(`start:${name}`);
        await new Promise((r) => setTimeout(r, options.delayMs?.[name] ?? 1));
        events.push(`end:${name}`);
        if (options.fail?.includes(name)) throw new Error(`${name} broke`);
      },
    ]),
  ) as Record<K, (ctx: JobContext) => Promise<void>>;
  return { events, jobs };
}

const TICK_NAMES = Object.keys(defaultTickJobs) as (keyof TickJobs)[];
const SIX_NAMES = Object.keys(defaultSixHourlyJobs) as (keyof SixHourlyJobs)[];

describe('crons の登録', () => {
  it('5 分ごとと 6 時間ごとの式を持つ', () => {
    expect(tickCron).toBe('*/5 * * * *');
    expect(sixHourlyCron).toBe('0 */6 * * *');
  });
});

describe('runTick（*/5）', () => {
  it('手順の順に走らせる。1 は2つ並列、2〜7 は直列、8〜11 は並列、13 が最後', async () => {
    const { events, jobs } = recorder(TICK_NAMES);
    const runs = await runTick(await context(), jobs);
    expect(runs.every((r) => r.ok)).toBe(true);
    expect(runs.map((r) => r.name).sort()).toEqual([...TICK_NAMES].sort());

    const at = (e: string) => events.indexOf(e);
    // 1: 両方が始まってから次へ
    expect(at('start:recoverStalledBroadcasts')).toBeLessThan(at('end:recoverStuckDeliveries'));
    expect(at('start:recoverStuckDeliveries')).toBeLessThan(at('end:recoverStalledBroadcasts'));
    const serial = [
      'refreshLineAccessTokens',
      'processDueReminders',
      'processDueEventReminders',
      'processDueMeetConsultationReminders',
      'processWebinarReminders',
      'processWebinarFollowups',
    ];
    expect(at(`start:${serial[0]}`)).toBeGreaterThan(Math.max(at('end:recoverStalledBroadcasts'), at('end:recoverStuckDeliveries')));
    for (let i = 1; i < serial.length; i++) expect(at(`start:${serial[i]}`)).toBe(at(`end:${serial[i - 1]}`) + 1);
    // 8〜11: 全部が始まってから、どれかが終わる（上限なしは並列）
    const parallel = [
      'processQueuedBroadcasts',
      'processScheduledBroadcasts',
      'processStepDeliveries',
      'processReminderDeliveries',
      'checkAccountHealth',
      'processPendingMileageEvents',
    ];
    const firstEnd = Math.min(...parallel.map((n) => at(`end:${n}`)));
    for (const n of parallel) {
      expect(at(`start:${n}`)).toBeGreaterThan(at('end:processWebinarFollowups'));
      expect(at(`start:${n}`)).toBeLessThan(firstEnd);
    }
    // 13: 8〜11 が全部終わってから
    expect(at('start:processInsightFetch')).toBeGreaterThan(Math.max(...parallel.map((n) => at(`end:${n}`))));
    expect(events.at(-1)).toBe('end:processInsightFetch');
  });

  it('1つのジョブが失敗しても残りは全部走り、失敗は結果と例外に残る', async () => {
    const { events, jobs } = recorder(TICK_NAMES, { fail: ['refreshLineAccessTokens', 'processQueuedBroadcasts'] });
    const runs = await runTick(await context(), jobs);
    for (const n of TICK_NAMES) expect(events).toContain(`end:${n}`);
    expect(runs.filter((r) => !r.ok).map((r) => r.name).sort()).toEqual(['processQueuedBroadcasts', 'refreshLineAccessTokens']);
    expect(() => throwIfFailed('tick', runs)).toThrow(/2 job\(s\) failed: refreshLineAccessTokens, processQueuedBroadcasts|2 job\(s\) failed: processQueuedBroadcasts, refreshLineAccessTokens/);
    expect(() => throwIfFailed('tick', runs.filter((r) => r.ok))).not.toThrow();
  });

  it('QUOTA_MONTHLY_MESSAGES_MAX があれば一斉配信の3つを queue → 予約 → シナリオの1本の直列にする', async () => {
    setEnv({ QUOTA_MONTHLY_MESSAGES_MAX: '1000' });
    const { events, jobs } = recorder(TICK_NAMES, {
      fail: ['processQueuedBroadcasts'],
      delayMs: { processQueuedBroadcasts: 5, processScheduledBroadcasts: 5 },
    });
    const runs = await runTick(await context(), jobs);
    const at = (e: string) => events.indexOf(e);
    expect(at('start:processScheduledBroadcasts')).toBeGreaterThan(at('end:processQueuedBroadcasts'));
    expect(at('start:processStepDeliveries')).toBeGreaterThan(at('end:processScheduledBroadcasts'));
    // 直列でも 9〜11 は並べて走る
    expect(at('start:processReminderDeliveries')).toBeLessThan(at('end:processQueuedBroadcasts'));
    // 先頭が失敗しても後ろの2つは走る
    expect(runs.find((r) => r.name === 'processStepDeliveries')?.ok).toBe(true);
  });

  it('6 時間ごとのジョブは走らせない', async () => {
    const tickRec = recorder(TICK_NAMES);
    const six = recorder(SIX_NAMES);
    await runTick(await context(new Date('2026-11-26T06:00:00Z')), tickRec.jobs);
    expect(six.events).toEqual([]);
    expect(tickRec.events.some((e) => SIX_NAMES.some((n) => e.endsWith(`:${n}`)))).toBe(false);
  });

  it('既定のジョブは空の DB で失敗しない', async () => {
    resetInsightThrottle();
    const runs = await runTick(await context(new Date('2026-11-26T03:00:00Z')));
    expect(runs.filter((r) => !r.ok)).toEqual([]);
    expect(runs).toHaveLength(TICK_NAMES.length);
    expect(lineApi.calls()).toHaveLength(0);
  });

  it('crons/tick の handler は scheduledTime を ctx.now にして走らせる', async () => {
    await expect(
      tick({ scheduledTime: Date.parse('2026-11-26T03:05:00Z'), cron: tickCron, noRetry() {} } as ScheduledController, {}, {} as ExecutionContext),
    ).resolves.toBeUndefined();
  });
});

describe('runSixHourly（0 */6）', () => {
  it('手順 14〜15 と掃除だけを直列に走らせ、5 分ごとのジョブは走らせない', async () => {
    setEnv({ LOG_RETENTION_DAYS: '30' });
    const { events, jobs } = recorder(SIX_NAMES);
    const runs = await runSixHourly(await context(), { retentionBucket: new MemoryR2Bucket() }, jobs);
    expect(runs.every((r) => r.ok && !r.skipped)).toBe(true);
    expect(events).toEqual(SIX_NAMES.flatMap((n) => [`start:${n}`, `end:${n}`]));
    expect(SIX_NAMES).toEqual([
      'enqueueFollowingMileageMilestones',
      'runExpirer',
      'runEventBookingExpirer',
      'runLogRetention',
      'pruneWebhookEvents',
      'pruneIncomingWebhookReplays',
    ]);
    expect(SIX_NAMES.some((n) => (TICK_NAMES as string[]).includes(n))).toBe(false);
  });

  it('LOG_RETENTION_DAYS が無ければ保持を飛ばす。あるのに束縛が無ければ失敗として残し、残りは走る', async () => {
    const skipped = recorder(SIX_NAMES);
    const runs = await runSixHourly(await context(), {}, skipped.jobs);
    expect(skipped.events).not.toContain('start:runLogRetention');
    expect(runs.find((r) => r.name === 'runLogRetention')).toMatchObject({ ok: true, skipped: true });

    setEnv({ LOG_RETENTION_DAYS: '30' });
    const unbound = recorder(SIX_NAMES);
    const failed = await runSixHourly(await context(), { retentionBucket: null }, unbound.jobs);
    expect(failed.find((r) => r.name === 'runLogRetention')?.ok).toBe(false);
    expect(unbound.events).toContain('end:pruneIncomingWebhookReplays');
  });

  it('既定のジョブは空の DB で失敗せず、7 日を過ぎた webhookEventId を消す', async () => {
    setEnv({ LOG_RETENTION_DAYS: '30' });
    const now = new Date('2026-11-26T06:00:00Z');
    await testDb()
      .insert(lineWebhookEvents)
      .values([
        { eventId: 'old', lineAccountId: null, receivedAt: '2026-11-18T15:00:00.000+09:00' },
        { eventId: 'recent', lineAccountId: null, receivedAt: '2026-11-25T15:00:00.000+09:00' },
      ]);
    const runs = await runSixHourly(await context(now), { retentionBucket: new MemoryR2Bucket() });
    expect(runs.filter((r) => !r.ok)).toEqual([]);
    expect((await testDb().select().from(lineWebhookEvents)).map((r) => r.eventId)).toEqual(['recent']);
  });

  it('crons/six-hourly の handler は env の IMAGES を退避先に渡す', async () => {
    await expect(
      sixHourly(
        { scheduledTime: Date.parse('2026-11-26T06:00:00Z'), cron: sixHourlyCron, noRetry() {} } as ScheduledController,
        { IMAGES: new MemoryR2Bucket() },
        {} as ExecutionContext,
      ),
    ).resolves.toBeUndefined();
  });
});
