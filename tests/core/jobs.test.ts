import { describe, expect, it } from 'vite-plus/test';
import { createJobContext, jobClientForAccount, type JobFunction } from '../../src/server/jobs';
import { processStepDeliveries } from '../../src/server/scenarios';
import { processPendingMileageEvents } from '../../src/server/mileage';
import { createLineAccount, lineApi } from '../helpers';

describe('createJobContext', () => {
  it('有効な line_accounts だけの LineClient と、env のトークンの既定の LineClient を持つ', async () => {
    const active = await createLineAccount();
    const inactive = await createLineAccount({ isActive: 0 });
    const now = new Date('2026-01-01T00:00:00Z');
    const ctx = await createJobContext({ now });
    expect(ctx.now).toBe(now);
    expect([...ctx.lineClients.keys()]).toEqual([active.id]);
    expect(ctx.workerUrl).toBeUndefined();

    await ctx.defaultLineClient.getBotInfo();
    expect(lineApi.last()!.headers.authorization).toBe('Bearer test-env-channel-token');
    // 無効なアカウントでも行があれば、そのトークンで作る
    await jobClientForAccount(ctx, inactive).getBotInfo();
    expect(lineApi.last()!.headers.authorization).toBe(`Bearer ${inactive.channelAccessToken}`);
  });

  it('ジョブ関数は (ctx) => Promise の形で並べられる', async () => {
    const jobs: JobFunction[] = [processStepDeliveries, (ctx) => processPendingMileageEvents(ctx, { limit: 100 })];
    const ctx = await createJobContext({ sleep: async () => {} });
    await expect(Promise.all(jobs.map((job) => job(ctx)))).resolves.toHaveLength(2);
  });
});
