import { broadcasts, messagesLog, notificationRules, notifications, outgoingWebhooks } from '@schema';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { countAccountMonthlyMessages, getQuotaUsage, monthStartJst, quotaConfig, wouldExceedMonthlyQuota } from '../../src/server/platform/quota';
import { clearPlanQuotaCache, getLinePlanQuotaShortfall, notifyQuotaAlert } from '../../src/server/platform/quota-alert';
import { jstNow } from '../../src/server/time';
import { call, createFriend, createLineAccount, createStaff, lineApi, setEnv, testDb } from '../helpers';

beforeEach(() => clearPlanQuotaCache());

async function logOutgoing(friendId: string, deliveryType: 'push' | 'reply' | 'test' | null, createdAt = jstNow()) {
  await testDb().insert(messagesLog).values({ id: crypto.randomUUID(), friendId, direction: 'outgoing', messageType: 'text', content: 'x', deliveryType, createdAt });
}

describe('quotaConfig', () => {
  it('正の整数だけを上限として読み、それ以外は 0（上限なし）', () => {
    expect(quotaConfig({ QUOTA_FRIENDS_MAX: ' 10 ', QUOTA_MONTHLY_MESSAGES_MAX: '1.5', QUOTA_NOTICE_URL: ' ' })).toEqual({
      friendsMax: 10,
      monthlyMessagesMax: 0,
      noticeUrl: null,
    });
  });

  it('月初は JST で数える', () => {
    // UTC 2026-11-30T16:00 は JST 2026-12-01T01:00
    expect(monthStartJst(new Date('2026-11-30T16:00:00Z'))).toBe('2026-12-01T00:00:00.000');
  });

  it('見込みが分からないか 0 なら止めない', () => {
    const usage = { friends: { used: 0, max: 0 }, monthlyMessages: { used: 9, max: 10 }, exceeded: false, noticeUrl: null };
    expect(wouldExceedMonthlyQuota(usage, null)).toBe(false);
    expect(wouldExceedMonthlyQuota(usage, 1)).toBe(false);
    expect(wouldExceedMonthlyQuota(usage, 2)).toBe(true);
  });
});

describe('getQuotaUsage と countAccountMonthlyMessages', () => {
  it('push と NULL を数え、reply と test と先月を数えない。broadcast API の success_count を足す', async () => {
    const account = await createLineAccount();
    const friend = await createFriend({ lineAccountId: account.id });
    await logOutgoing(friend.id, 'push');
    await logOutgoing(friend.id, null);
    await logOutgoing(friend.id, 'reply');
    await logOutgoing(friend.id, 'test');
    await logOutgoing(friend.id, 'push', '2000-01-01T00:00:00.000+09:00');
    await testDb().insert(broadcasts).values({
      id: crypto.randomUUID(),
      title: 't',
      messageType: 'text',
      messageContent: 'x',
      targetType: 'all',
      status: 'sent',
      sentAt: jstNow(),
      successCount: 5,
      lineRequestId: 'req',
      lineAccountId: account.id,
    });

    const usage = await getQuotaUsage(new Date(), { QUOTA_FRIENDS_MAX: '1', QUOTA_MONTHLY_MESSAGES_MAX: '7' });
    expect(usage).toEqual({ friends: { used: 1, max: 1 }, monthlyMessages: { used: 7, max: 7 }, exceeded: true, noticeUrl: null });
    expect(await countAccountMonthlyMessages(account.id)).toBe(7);
  });
});

describe('GET /api/usage', () => {
  it('上限が無ければ数えずに 0 を返す', async () => {
    const staff = await createStaff();
    const res = await call('GET', '/api/usage', { bearer: staff.apiKey });
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({
      success: true,
      data: { friends: { used: 0, max: 0 }, monthlyMessages: { used: 0, max: 0 }, exceeded: false, noticeUrl: null },
    });
  });

  it('env の上限と案内の URL を返す', async () => {
    setEnv({ QUOTA_FRIENDS_MAX: '1', QUOTA_NOTICE_URL: 'https://example.test/plan' });
    await createFriend();
    await createFriend();
    const staff = await createStaff();
    const res = await call('GET', '/api/usage', { bearer: staff.apiKey });
    expect(res.json().data).toMatchObject({ friends: { used: 2, max: 1 }, exceeded: true, noticeUrl: 'https://example.test/plan' });
  });

  it('未認証は 401', async () => {
    const res = await call('GET', '/api/usage');
    expect(res.status).toBe(401);
  });
});

describe('getLinePlanQuotaShortfall', () => {
  const client = (value: number, used: number) => ({
    getMessageQuota: async () => ({ type: 'limited', value }),
    getMessageQuotaConsumption: async () => ({ totalUsage: used }),
  });

  it('足りれば null、足りなければ不足の中身', async () => {
    expect(await getLinePlanQuotaShortfall(client(100, 10), 90)).toBeNull();
    expect(await getLinePlanQuotaShortfall(client(100, 10), 91)).toEqual({ limit: 100, consumption: 10, remaining: 90, audience: 91 });
  });

  it('確認の失敗は通す。残量 0 は人数の数え上げが失敗しても止める', async () => {
    const broken = { getMessageQuota: async () => Promise.reject(new Error('x')), getMessageQuotaConsumption: async () => ({ totalUsage: 0 }) };
    expect(await getLinePlanQuotaShortfall(broken, 10)).toBeNull();
    const zero = await getLinePlanQuotaShortfall(client(5, 5), async () => Promise.reject(new Error('count failed')));
    expect(zero).toEqual({ limit: 5, consumption: 5, remaining: 0, audience: 0 });
  });

  it('上限なしのプランは null', async () => {
    const none = { getMessageQuota: async () => ({ type: 'none' }), getMessageQuotaConsumption: async () => ({ totalUsage: 0 }) };
    expect(await getLinePlanQuotaShortfall(none, 1_000_000)).toBeNull();
  });
});

describe('notifyQuotaAlert', () => {
  const shortfall = { limit: 100, consumption: 100, remaining: 0, audience: 30 };

  it('health-check は同じアカウントで月に 1 回だけ', async () => {
    expect(await notifyQuotaAlert({ lineAccountId: 'acc-1', accountName: '本店', shortfall, source: 'health-check' })).toBe(true);
    expect(await notifyQuotaAlert({ lineAccountId: 'acc-1', accountName: '本店', shortfall, source: 'health-check' })).toBe(false);
    expect(await notifyQuotaAlert({ lineAccountId: 'acc-2', shortfall, source: 'health-check' })).toBe(true);
    const rows = await testDb().select().from(notifications);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.title).toBe('LINEプラン月間クォータ不足: 本店');
    expect(rows[0]!.body).toContain('残り0通 / 上限100通 (消費100通)。配信対象 約30人に足りず');
  });

  it('pre-send は毎回知らせる', async () => {
    await notifyQuotaAlert({ lineAccountId: 'a', shortfall, source: 'pre-send', broadcastTitle: '秋の案内' });
    await notifyQuotaAlert({ lineAccountId: 'a', shortfall, source: 'pre-send', broadcastTitle: '秋の案内' });
    const rows = await testDb().select().from(notifications);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.body).toMatch(/^一斉配信「秋の案内」を送信前に中止しました。/);
  });

  it('ルールのチャネルごとに行を作り、webhook は届いたときだけ sent。署名を付けて送る', async () => {
    await testDb().insert(notificationRules).values({ id: 'rule-1', name: 'q', eventType: 'quota_alert', channels: '["webhook","email"]' });
    await testDb().insert(outgoingWebhooks).values({ id: 'wh-1', name: 'slack', url: 'https://hooks.example.test/q', eventTypes: '["quota_alert"]', secret: 's3cret' });
    await testDb().insert(outgoingWebhooks).values({ id: 'wh-2', name: 'other', url: 'https://hooks.example.test/other', eventTypes: '["friend_add"]' });
    const posted: Request[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      if (new URL(req.url).hostname === 'hooks.example.test') {
        posted.push(req);
        return new Response('ok');
      }
      return lineApi.fetch(input, init);
    });

    expect(await notifyQuotaAlert({ lineAccountId: 'a', shortfall, source: 'proxy-pre-send' })).toBe(true);
    expect(posted.map((r) => r.url)).toEqual(['https://hooks.example.test/q']);
    const body = await posted[0]!.text();
    expect(JSON.parse(body)).toMatchObject({ event: 'quota_alert', data: { eventData: { lineAccountId: 'a', source: 'proxy-pre-send', remaining: 0 } } });
    expect(posted[0]!.headers.get('x-webhook-signature')).toMatch(/^[0-9a-f]{64}$/);

    const rows = await testDb().select().from(notifications);
    const byChannel = Object.fromEntries(rows.map((r) => [r.channel, r.status]));
    expect(byChannel).toEqual({ dashboard: 'sent', webhook: 'sent', email: 'pending' });
  });

  it('webhook が届かなければ webhook の行は failed。例外は投げない', async () => {
    await testDb().insert(notificationRules).values({ id: 'rule-1', name: 'q', eventType: 'quota_alert', channels: '["webhook"]' });
    await testDb().insert(outgoingWebhooks).values({ id: 'wh-1', name: 'x', url: 'https://hooks.example.test/q', eventTypes: '["*"]' });
    // テストの fetch は LINE 以外のホストで例外になる
    expect(await notifyQuotaAlert({ lineAccountId: 'a', shortfall, source: 'upstream-429' })).toBe(true);
    const rows = await testDb().select().from(notifications);
    expect(Object.fromEntries(rows.map((r) => [r.channel, r.status]))).toEqual({ dashboard: 'sent', webhook: 'failed' });
  });

  it('残量が取れなかった（limit 0）ときは数字を出さない', async () => {
    await notifyQuotaAlert({ lineAccountId: 'a', shortfall: { limit: 0, consumption: 0, remaining: 0, audience: 0 }, source: 'upstream-429' });
    const [row] = await testDb().select().from(notifications);
    expect(row!.body).toContain('残量の詳細は取得できませんでした');
  });
});
