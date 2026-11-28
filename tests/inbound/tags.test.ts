import { affiliateOffers, engagementEvents, friendTags, mileageEventQueue, tags } from '@schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import { call, cookieSession, createFriend, testDb } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';
import { ensureDefaultMileageProgram } from '../../src/server/mileage/events';
import { OWNER_ADMIN_ONLY, UNAUTHORIZED, keys, makeTag, tagFriend } from './ops-fixtures';

describe('GET /api/tags', () => {
  it('名前の順に返し、withCounts=1 のときだけ friendCount を付ける', async () => {
    const b = await makeTag({ name: 'b', mileageMultiplierBps: 1500 });
    await makeTag({ name: 'a' });
    const friend = await createFriend();
    await tagFriend(friend.id, b.id);

    const plain = await call('GET', '/api/tags', { bearer: FAKE_ENV_KEY });
    expect(plain.status).toBe(200);
    expect(plain.json().data.map((t: { name: string }) => t.name)).toEqual(['a', 'b']);
    expect(plain.json().data[1]).toEqual({
      id: b.id,
      name: 'b',
      color: '#3B82F6',
      mileageReward: 0,
      referralMileageReward: 0,
      mileageMultiplierBps: 1500,
      mileageMultiplierPriority: 0,
      createdAt: b.createdAt,
    });

    const counted = await call('GET', '/api/tags?withCounts=1', { bearer: FAKE_ENV_KEY });
    expect(counted.json().data.map((t: { friendCount: number }) => t.friendCount)).toEqual([0, 1]);
  });

  it('未認証は 401', async () => {
    const res = await call('GET', '/api/tags');
    expect(res.status).toBe(401);
    expect(res.json()).toEqual(UNAUTHORIZED);
  });
});

describe('POST /api/tags', () => {
  it('201 で作る。名前は trim、色の既定は #3B82F6', async () => {
    const res = await call('POST', '/api/tags', { bearer: FAKE_ENV_KEY, json: { name: '  VIP  ' } });
    expect(res.status).toBe(201);
    expect(res.json().data).toMatchObject({ name: 'VIP', color: '#3B82F6', mileageReward: 0 });
  });

  it('名前が無ければ 400、重複は 409', async () => {
    const empty = await call('POST', '/api/tags', { bearer: FAKE_ENV_KEY, json: { name: '   ' } });
    expect(empty.status).toBe(400);
    expect(empty.json()).toEqual({ success: false, error: 'name is required' });
    await makeTag({ name: 'dup' });
    const dup = await call('POST', '/api/tags', { bearer: FAKE_ENV_KEY, json: { name: 'dup' } });
    expect(dup.status).toBe(409);
    expect(dup.json()).toEqual({ success: false, error: 'tag name already exists' });
  });

  it('staff でも作れる。未認証は 401', async () => {
    const k = await keys();
    expect((await call('POST', '/api/tags', { bearer: k.staff, json: { name: 's' } })).status).toBe(201);
    expect((await call('POST', '/api/tags', { json: { name: 'x' } })).status).toBe(401);
  });
});

describe('DELETE /api/tags/:id', () => {
  it('owner・admin は消せる。friend_tags は CASCADE。存在しなくても成功', async () => {
    const k = await keys();
    const tag = await makeTag();
    const friend = await createFriend();
    await tagFriend(friend.id, tag.id);
    const res = await call('DELETE', `/api/tags/${tag.id}`, { bearer: k.admin });
    expect(res.json()).toEqual({ success: true, data: null });
    expect(await testDb().select().from(friendTags)).toEqual([]);
    expect((await call('DELETE', '/api/tags/missing', { bearer: k.owner })).status).toBe(200);
  });

  it('staff は 403', async () => {
    const k = await keys();
    const tag = await makeTag();
    const res = await call('DELETE', `/api/tags/${tag.id}`, { bearer: k.staff });
    expect(res.status).toBe(403);
    expect(res.json()).toEqual(OWNER_ADMIN_ONLY);
    expect(await testDb().select().from(tags).where(eq(tags.id, tag.id))).toHaveLength(1);
  });

  it('CASCADE の無い参照（affiliate_offers）があれば 409', async () => {
    const tag = await makeTag();
    await ensureDefaultMileageProgram();
    await testDb().insert(affiliateOffers).values({ id: crypto.randomUUID(), name: 'o', tagId: tag.id, createdAt: '2026-01-01' });
    const res = await call('DELETE', `/api/tags/${tag.id}`, { bearer: FAKE_ENV_KEY });
    expect(res.status).toBe(409);
    expect(res.json()).toEqual({ success: false, error: 'tag is referenced by other records (e.g. affiliate offers)' });
  });

  it('cookie の変更系は CSRF つきで通る', async () => {
    const k = await keys();
    const tag = await makeTag();
    const res = await call('DELETE', `/api/tags/${tag.id}`, cookieSession(k.owner));
    expect(res.status).toBe(200);
  });

  it('未認証は 401', async () => {
    expect((await call('DELETE', '/api/tags/x')).status).toBe(401);
  });
});

describe('PATCH /api/tags/:id/mileage', () => {
  it('設定を保存し、報酬が正なら付いている友だちの分を積む。2回目は積まない', async () => {
    const tag = await makeTag();
    const friend = await createFriend();
    await tagFriend(friend.id, tag.id, '2026-02-01T00:00:00.000+09:00');

    const res = await call('PATCH', `/api/tags/${tag.id}/mileage`, {
      bearer: FAKE_ENV_KEY,
      json: { rewardMiles: 100, multiplierBps: '', multiplierPriority: 3 },
    });
    expect(res.status).toBe(200);
    expect(res.json().data.tag).toMatchObject({ mileageReward: 100, referralMileageReward: 0, mileageMultiplierBps: null, mileageMultiplierPriority: 3 });
    expect(res.json().data.queued).toBe(1);
    const [event] = await testDb().select().from(engagementEvents);
    expect(event).toMatchObject({
      id: `tag-event:${friend.id}:${tag.id}`,
      idempotencyKey: `tag:${friend.id}:${tag.id}:2026-02-01T00:00:00.000+09:00`,
      eventType: 'tag_added',
      source: 'tag',
      actorFriendId: friend.id,
    });
    expect(await testDb().select().from(mileageEventQueue)).toHaveLength(1);

    const again = await call('PATCH', `/api/tags/${tag.id}/mileage`, { bearer: FAKE_ENV_KEY, json: { rewardMiles: 100 } });
    expect(again.json().data.queued).toBe(0);
  });

  it('報酬が 0 なら積まない。省略した項目は 0 に戻る', async () => {
    const tag = await makeTag({ mileageReward: 50, mileageMultiplierPriority: 9 });
    const friend = await createFriend();
    await tagFriend(friend.id, tag.id);
    const res = await call('PATCH', `/api/tags/${tag.id}/mileage`, { bearer: FAKE_ENV_KEY, json: {} });
    expect(res.json().data).toMatchObject({ tag: { mileageReward: 0, mileageMultiplierPriority: 0 }, queued: 0 });
    expect(await testDb().select().from(engagementEvents)).toEqual([]);
  });

  it.each([
    [{ rewardMiles: -1 }, 'rewardMiles must be an integer between 0 and 1000000'],
    [{ referralRewardMiles: 1.5 }, 'referralRewardMiles must be an integer between 0 and 1000000'],
    [{ multiplierBps: 999 }, 'multiplierBps must be null or an integer between 1000 and 100000'],
    [{ multiplierPriority: 1001 }, 'multiplierPriority must be an integer between 0 and 1000'],
  ])('範囲の外は 400（%o）', async (json, error) => {
    const tag = await makeTag();
    const res = await call('PATCH', `/api/tags/${tag.id}/mileage`, { bearer: FAKE_ENV_KEY, json });
    expect(res.status).toBe(400);
    expect(res.json()).toEqual({ success: false, error });
  });

  it('タグが無ければ 404、未認証は 401', async () => {
    const res = await call('PATCH', '/api/tags/missing/mileage', { bearer: FAKE_ENV_KEY, json: {} });
    expect(res.status).toBe(404);
    expect(res.json()).toEqual({ success: false, error: 'Not found' });
    expect((await call('PATCH', '/api/tags/x/mileage', { json: {} })).status).toBe(401);
  });
});
