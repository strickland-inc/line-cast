import { adPlatforms, outgoingWebhooks, refTracking } from '@schema';
import { describe, expect, it } from 'vite-plus/test';
import { fireEvent } from '../../src/server/events/bus';
import { hmacSha256Hex } from '../../src/server/webhooks';
import { createFriend, testDb } from '../helpers';
import { stubExternal } from './_external';

const SECRET = 'k'.repeat(32);

async function insertOutgoing(url: string, eventTypes: string[], values: Partial<typeof outgoingWebhooks.$inferInsert> = {}) {
  await testDb()
    .insert(outgoingWebhooks)
    .values({ id: crypto.randomUUID(), name: 'o', url, eventTypes: JSON.stringify(eventTypes), secret: SECRET, ...values });
}

describe('outgoing-webhooks のハンドラ', () => {
  it('購読しているものと * にだけ署名つきで送り、replyToken を外す', async () => {
    const friend = await createFriend();
    await insertOutgoing('https://hooks.example.test/match', ['message_received']);
    await insertOutgoing('https://hooks.example.test/all', ['*']);
    await insertOutgoing('https://hooks.example.test/other', ['friend_add']);
    await insertOutgoing('https://hooks.example.test/off', ['*'], { isActive: 0 });
    const calls = stubExternal();

    await fireEvent({
      type: 'message_received',
      friendId: friend.id,
      lineAccountId: null,
      eventData: { text: 'hi', replyToken: 'reply-secret-token' },
    });

    expect(calls.map((c) => c.url).sort()).toEqual(['https://hooks.example.test/all', 'https://hooks.example.test/match']);
    for (const c of calls) {
      expect(c.body).not.toContain('reply-secret-token');
      const sent = JSON.parse(c.body);
      expect(sent).toMatchObject({ event: 'message_received', data: { friendId: friend.id, eventData: { text: 'hi' } } });
      expect(sent.timestamp).toMatch(/\+09:00$/);
      expect(c.headers['content-type']).toBe('application/json');
      expect(c.headers['x-webhook-signature']).toBe(await hmacSha256Hex(SECRET, c.body));
    }
  });

  it('送り先の失敗は握りつぶす', async () => {
    await insertOutgoing('https://hooks.example.test/down', ['*']);
    stubExternal(() => {
      throw new Error('network down');
    });
    await expect(fireEvent({ type: 'cv_fire', friendId: null, lineAccountId: null, eventData: {} })).resolves.toBeUndefined();
  });
});

describe('ad-conversions のハンドラ', () => {
  it('CV 名を持つイベントだけ広告へ送る', async () => {
    const friend = await createFriend();
    await testDb().insert(refTracking).values({ id: crypto.randomUUID(), refCode: 'ad', friendId: friend.id, fbclid: 'FB' });
    await testDb()
      .insert(adPlatforms)
      .values({ id: crypto.randomUUID(), name: 'meta', config: JSON.stringify({ pixel_id: 'P', access_token: 'T' }) });
    const calls = stubExternal();

    await fireEvent({ type: 'cv_fire', friendId: friend.id, lineAccountId: null, eventData: {} });
    expect(calls.filter((c) => c.host === 'graph.facebook.com')).toHaveLength(0);

    await fireEvent({ type: 'cv_fire', friendId: friend.id, lineAccountId: null, eventData: { conversionEventName: 'Purchase', conversionValue: 1200 } });
    const meta = calls.filter((c) => c.host === 'graph.facebook.com');
    expect(meta).toHaveLength(1);
    expect(JSON.parse(meta[0]!.body).data[0]).toMatchObject({ event_name: 'Purchase', custom_data: { currency: 'JPY', value: 1200 } });
  });
});
