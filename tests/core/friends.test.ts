import { friendScores, friends, scoringRules } from '@schema';
import { describe, expect, it } from 'vite-plus/test';
import { eq } from 'void/db';
import {
  addScore,
  applyScoring,
  ensureFriendForWebhookUser,
  getFriendById,
  getFriendByLineUserId,
  getFriendByLineUserIdForAccount,
  getFriendScore,
  getMergedMetadataByUserId,
  listFriendsByAccount,
  mergeFriendMetadata,
  parseMetadata,
  recordFollow,
  recordUnfollow,
  resolveFriendMetadata,
  serializeFriend,
  setFriendFirstTrackedLinkIfNull,
  updateFriendFollowStatus,
} from '../../src/server/friends';
import { createFriend, createLineAccount, testDb } from '../helpers';

const LINE_USER = 'U' + 'a'.repeat(32);

describe('follow と unfollow', () => {
  it('新しい友だちは追従の時刻を3つとも今で入れ、アカウントを書く', async () => {
    const account = await createLineAccount();
    const { friend, created } = await recordFollow({ lineUserId: LINE_USER, displayName: 'A', pictureUrl: 'https://p', statusMessage: 's', lineAccountId: account.id });
    expect(created).toBe(true);
    expect(friend).toMatchObject({ displayName: 'A', isFollowing: 1, lineAccountId: account.id, unfollowCount: 0 });
    expect(friend.firstFollowedAt).toBe(friend.currentFollowStartedAt);
    expect(friend.lastFollowedAt).toBe(friend.firstFollowedAt);
    expect(friend.firstFollowedAt).toMatch(/\+09:00$/);
  });

  it('unfollow は追従中だった行だけ数え、もう一度 follow すると追従開始を更新する。first_followed_at は変えない', async () => {
    const { friend: first } = await recordFollow({ lineUserId: LINE_USER, displayName: 'A' });
    await recordUnfollow(LINE_USER);
    await recordUnfollow(LINE_USER);
    const gone = (await getFriendByLineUserId(LINE_USER))!;
    expect(gone).toMatchObject({ isFollowing: 0, currentFollowStartedAt: null, unfollowCount: 1 });
    expect(gone.lastUnfollowedAt).not.toBeNull();

    await new Promise((r) => setTimeout(r, 5));
    const { friend: back, created } = await recordFollow({ lineUserId: LINE_USER, displayName: 'B' });
    expect(created).toBe(false);
    expect(back).toMatchObject({ displayName: 'B', isFollowing: 1, firstFollowedAt: first.firstFollowedAt, unfollowCount: 1 });
    expect(back.currentFollowStartedAt).not.toBe(first.currentFollowStartedAt);

    // 追従中の follow（webhook の再送など）は追従開始を変えない
    const { friend: again } = await recordFollow({ lineUserId: LINE_USER, displayName: 'B' });
    expect(again.currentFollowStartedAt).toBe(back.currentFollowStartedAt);
  });

  it('first_followed_at が空の古い行は created_at を入れる。アカウントは follow のたびに上書き', async () => {
    const acc1 = await createLineAccount();
    const acc2 = await createLineAccount();
    const legacy = await createFriend({ lineUserId: LINE_USER, firstFollowedAt: null, lineAccountId: acc1.id });
    const { friend } = await recordFollow({ lineUserId: LINE_USER, lineAccountId: acc2.id });
    expect(friend.firstFollowedAt).toBe(legacy.createdAt);
    expect(friend.lineAccountId).toBe(acc2.id);
  });

  it('updateFriendFollowStatus(true) は追従していなかった行だけ追従開始を今にする', async () => {
    await createFriend({ lineUserId: LINE_USER, isFollowing: 0 });
    await updateFriendFollowStatus(LINE_USER, true);
    const row = (await getFriendByLineUserId(LINE_USER))!;
    expect(row.isFollowing).toBe(1);
    expect(row.currentFollowStartedAt).not.toBeNull();
  });

  it('webhook の利用者: 行が無ければプロフィールで作り、アカウントが違えば上書きする', async () => {
    const account = await createLineAccount();
    const made = await ensureFriendForWebhookUser({ lineUserId: LINE_USER, lineAccountId: null, fetchProfile: async () => ({ displayName: 'P' }) });
    expect(made.displayName).toBe('P');
    const failing = await ensureFriendForWebhookUser({
      lineUserId: 'U' + 'b'.repeat(32),
      lineAccountId: null,
      fetchProfile: async () => {
        throw new Error('profile down');
      },
    });
    expect(failing.displayName).toBeNull();
    const moved = await ensureFriendForWebhookUser({ lineUserId: LINE_USER, lineAccountId: account.id, fetchProfile: async () => null });
    expect(moved).toMatchObject({ id: made.id, lineAccountId: account.id, isFollowing: 1 });
  });
});

describe('読み出し', () => {
  it('id・LINE の userId・アカウントで引く', async () => {
    const acc = await createLineAccount();
    const a = await createFriend({ lineAccountId: acc.id });
    await createFriend({ lineAccountId: acc.id, isFollowing: 0 });
    expect((await getFriendById(a.id))?.id).toBe(a.id);
    expect(await getFriendById('none')).toBeNull();
    expect((await getFriendByLineUserIdForAccount(a.lineUserId, 'other'))?.id).toBe(a.id);
    expect(await listFriendsByAccount(acc.id)).toHaveLength(2);
    expect(await listFriendsByAccount(acc.id, { followingOnly: true })).toHaveLength(1);
    expect(serializeFriend(a)).toMatchObject({ id: a.id, isFollowing: true, metadata: {}, lineAccountId: acc.id });
  });

  it('first_tracked_link_id は空のときだけ入れる', async () => {
    const f = await createFriend();
    const { trackedLinks } = await import('@schema');
    await testDb().insert(trackedLinks).values([
      { id: 'l1', name: 'a', originalUrl: 'https://a' },
      { id: 'l2', name: 'b', originalUrl: 'https://b' },
    ]);
    await setFriendFirstTrackedLinkIfNull(f.id, 'l1');
    await setFriendFirstTrackedLinkIfNull(f.id, 'l2');
    expect((await getFriendById(f.id))!.firstTrackedLinkId).toBe('l1');
  });
});

describe('metadata', () => {
  it('浅くマージする。nullDeletes なら null の項目を消す', async () => {
    const f = await createFriend({ metadata: JSON.stringify({ a: 1, b: { x: 1 } }) });
    const merged = await mergeFriendMetadata(f.id, { b: { y: 2 }, c: null });
    expect(parseMetadata(merged!.metadata)).toEqual({ a: 1, b: { y: 2 }, c: null });
    const deleted = await mergeFriendMetadata(f.id, { a: null }, { nullDeletes: true });
    expect(parseMetadata(deleted!.metadata)).toEqual({ b: { y: 2 }, c: null });
    expect(await mergeFriendMetadata('none', { a: 1 })).toBeNull();
    expect(parseMetadata('{broken')).toEqual({});
  });

  it('同じ user_id の行をまとめる。新しい行が優先で、空の値は採らない', async () => {
    const older = await createFriend({ userId: 'u', metadata: JSON.stringify({ plan: 'old', name: 'N' }), updatedAt: '2026-01-01T00:00:00.000+09:00' });
    await createFriend({ userId: 'u', metadata: JSON.stringify({ plan: 'new', name: '' }), updatedAt: '2026-02-01T00:00:00.000+09:00' });
    expect(await getMergedMetadataByUserId('u')).toEqual({ plan: 'new', name: 'N' });
    expect(await resolveFriendMetadata(older)).toEqual({ plan: 'new', name: 'N' });
    expect(await resolveFriendMetadata({ userId: null, metadata: '{"solo":1}' })).toEqual({ solo: 1 });
  });
});

describe('スコア', () => {
  it('addScore は履歴を残して friends.score を足す。applyScoring は有効なルールを全部足す', async () => {
    const f = await createFriend();
    await addScore({ friendId: f.id, scoreChange: 5, reason: 'manual' });
    expect(await getFriendScore(f.id)).toBe(5);
    await testDb().insert(scoringRules).values([
      { id: 'r1', name: 'msg', eventType: 'message_received', scoreValue: 2 },
      { id: 'r2', name: 'msg2', eventType: 'message_received', scoreValue: 3 },
      { id: 'r3', name: 'off', eventType: 'message_received', scoreValue: 100, isActive: 0 },
    ]);
    expect(await applyScoring(f.id, 'message_received')).toBe(5);
    expect(await getFriendScore(f.id)).toBe(10);
    const history = await testDb().select().from(friendScores).where(eq(friendScores.friendId, f.id));
    expect(history.map((h) => h.reason).sort()).toEqual(['manual', 'message_received → msg', 'message_received → msg2']);
    expect(await getFriendScore('none')).toBe(0);
    expect((await testDb().select().from(friends).where(eq(friends.id, f.id)))[0]!.score).toBe(10);
  });
});
