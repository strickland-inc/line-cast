import { engagementEvents, friendTags, mileageEventQueue } from '@schema';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq } from 'void/db';
import type { FiredEvent } from '../../src/server/events/bus';

const fired: FiredEvent[] = [];
let onFire: ((event: FiredEvent) => Promise<void>) | null = null;
vi.mock('../../src/server/events/bus', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/server/events/bus')>();
  return {
    ...original,
    fireEvent: async (event: FiredEvent) => {
      fired.push(event);
      if (onFire) await onFire(event);
    },
  };
});

const {
  addTagToFriend,
  attachTagAndFireSideEffects,
  attachTagFromStaff,
  detachTagFromStaff,
  getFriendTags,
  getFriendTagsByIds,
  getFriendsByTag,
  removeTagFromFriend,
  resolveTagEventAccount,
  TagAutomationCycleError,
} = await import('../../src/server/tags');
const { createFriend, createLineAccount, lineApi, testDb } = await import('../helpers');
const { createScenario, createStep, createTag, enrollmentsOf } = await import('./fixtures');

beforeEach(() => {
  fired.length = 0;
  onFire = null;
});

async function tagRows(friendId: string) {
  return testDb().select().from(friendTags).where(eq(friendTags.friendId, friendId));
}

describe('attachTagAndFireSideEffects', () => {
  it('新しく付いたときだけ、マイル・tag_added のシナリオ登録・tag_change を起こす', async () => {
    const account = await createLineAccount();
    const friend = await createFriend({ lineAccountId: account.id });
    const tag = await createTag();
    const scenario = await createScenario({ triggerType: 'tag_added', triggerTagId: tag.id });
    await createStep(scenario.id);
    const otherTagScenario = await createScenario({ triggerType: 'tag_added', triggerTagId: (await createTag()).id });

    expect(await attachTagAndFireSideEffects(friend.id, tag.id)).toEqual({ added: true });
    expect(await tagRows(friend.id)).toHaveLength(1);
    const enrollments = await enrollmentsOf(friend.id);
    expect(enrollments.map((e) => e.scenarioId)).toEqual([scenario.id]);
    expect(enrollments.map((e) => e.scenarioId)).not.toContain(otherTagScenario.id);
    expect(fired).toEqual([{ type: 'tag_change', friendId: friend.id, lineAccountId: account.id, eventData: { tagId: tag.id, action: 'add' } }]);
    const events = await testDb().select().from(engagementEvents);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ eventType: 'tag_added', source: 'tag', actorFriendId: friend.id });
    expect(events[0]!.idempotencyKey).toMatch(new RegExp(`^tag:tag_added:${friend.id}:${tag.id}:`));
    expect(await testDb().select().from(mileageEventQueue)).toHaveLength(1);
    // push 文脈が無いので即時には送らない（cron 待ち）
    expect(lineApi.calls('POST', '/v2/bot/message/push')).toHaveLength(0);

    // 付いていれば何も起こさない
    expect(await attachTagAndFireSideEffects(friend.id, tag.id)).toEqual({ added: false });
    expect(fired).toHaveLength(1);
    expect(await testDb().select().from(engagementEvents)).toHaveLength(1);
    expect(await enrollmentsOf(friend.id)).toHaveLength(1);
  });

  it('一度でも登録したシナリオ（完了済みを含む）には登録し直さない', async () => {
    const friend = await createFriend();
    const tag = await createTag();
    const scenario = await createScenario({ triggerType: 'tag_added', triggerTagId: tag.id });
    await createStep(scenario.id);
    await attachTagAndFireSideEffects(friend.id, tag.id);
    await testDb().update((await import('@schema')).friendScenarios).set({ status: 'completed' });
    await removeTagFromFriend(friend.id, tag.id);
    await attachTagAndFireSideEffects(friend.id, tag.id);
    expect(await enrollmentsOf(friend.id)).toHaveLength(1);
  });

  it('push 文脈があれば step 1 を即時に push する', async () => {
    const account = await createLineAccount();
    const friend = await createFriend({ lineAccountId: account.id });
    const tag = await createTag();
    const scenario = await createScenario({ triggerType: 'tag_added', triggerTagId: tag.id });
    await createStep(scenario.id, { messageContent: 'ようこそ' });
    await attachTagAndFireSideEffects(friend.id, tag.id, { push: { workerUrl: 'https://w.test' } });
    const push = lineApi.calls('POST', '/v2/bot/message/push')[0]!;
    expect(push.headers.authorization).toBe(`Bearer ${account.channelAccessToken}`);
    expect(push.json().messages).toEqual([{ type: 'text', text: 'ようこそ' }]);
    expect((await enrollmentsOf(friend.id))[0]).toMatchObject({ status: 'completed' });
  });

  it('tag_change の中で同じタグを外して付け直すと、副作用を繰り返さずに TagAutomationCycleError', async () => {
    const friend = await createFriend();
    const tag = await createTag();
    const errors: unknown[] = [];
    onFire = async (event) => {
      if (fired.length > 1) return;
      await removeTagFromFriend(event.friendId!, tag.id);
      try {
        await attachTagAndFireSideEffects(event.friendId!, tag.id);
      } catch (error) {
        errors.push(error);
      }
    };
    await attachTagAndFireSideEffects(friend.id, tag.id);
    expect(errors[0]).toBeInstanceOf(TagAutomationCycleError);
    expect(fired).toHaveLength(1);
    expect(await testDb().select().from(engagementEvents)).toHaveLength(1);
  });
});

describe('ほかの付け外し', () => {
  it('addTagToFriend はマイルだけで、シナリオもイベントも起こさない', async () => {
    const friend = await createFriend();
    const tag = await createTag();
    const scenario = await createScenario({ triggerType: 'tag_added', triggerTagId: tag.id });
    await createStep(scenario.id);
    expect(await addTagToFriend(friend.id, tag.id)).toBe(true);
    expect(await addTagToFriend(friend.id, tag.id)).toBe(false);
    expect(fired).toHaveLength(0);
    expect(await enrollmentsOf(friend.id)).toHaveLength(0);
    expect(await testDb().select().from(engagementEvents)).toHaveLength(1);
  });

  it('removeTagFromFriend は tag_change を起こさない。管理画面の取り外しは remove を起こす', async () => {
    const friend = await createFriend();
    const tag = await createTag();
    await addTagToFriend(friend.id, tag.id);
    await removeTagFromFriend(friend.id, tag.id);
    expect(await tagRows(friend.id)).toHaveLength(0);
    expect(fired).toHaveLength(0);
    await addTagToFriend(friend.id, tag.id);
    await detachTagFromStaff(friend.id, tag.id);
    expect(fired.map((e) => e.eventData.action)).toEqual(['remove']);
  });

  it('管理画面からの付与は、付いていても毎回 tag_change を起こす', async () => {
    const friend = await createFriend();
    const tag = await createTag();
    expect(await attachTagFromStaff(friend.id, tag.id)).toEqual({ added: true });
    expect(await attachTagFromStaff(friend.id, tag.id)).toEqual({ added: false });
    expect(fired.map((e) => e.eventData.action)).toEqual(['add', 'add']);
  });

  it('読み出し', async () => {
    const acc = await createLineAccount();
    const a = await createFriend({ lineAccountId: acc.id });
    const b = await createFriend();
    const t1 = await createTag({ name: 'b-tag' });
    const t2 = await createTag({ name: 'a-tag' });
    await addTagToFriend(a.id, t1.id);
    await addTagToFriend(a.id, t2.id);
    await addTagToFriend(b.id, t1.id);
    expect((await getFriendTags(a.id)).map((t) => t.name)).toEqual(['a-tag', 'b-tag']);
    const byIds = await getFriendTagsByIds([a.id, b.id, 'none']);
    expect(byIds.get(b.id)!.map((t) => t.id)).toEqual([t1.id]);
    expect(byIds.get('none')).toEqual([]);
    expect((await getFriendsByTag(t1.id)).length).toBe(2);
    expect((await getFriendsByTag(t1.id, acc.id)).map((f) => f.id)).toEqual([a.id]);
  });
});

describe('resolveTagEventAccount', () => {
  it('友だちのアカウントが正。指定と違えば例外。無ければ指定、チャネル、ただ1つの有効なアカウント', async () => {
    const acc = await createLineAccount();
    const assigned = await createFriend({ lineAccountId: acc.id });
    expect(await resolveTagEventAccount(assigned.id)).toEqual({ accountId: acc.id, accessToken: acc.channelAccessToken });
    await expect(resolveTagEventAccount(assigned.id, 'other')).rejects.toThrow('does not match');

    const legacy = await createFriend({ lineAccountId: null });
    expect((await resolveTagEventAccount(legacy.id)).accountId).toBe(acc.id);
    expect((await resolveTagEventAccount(legacy.id, null, acc.channelId)).accountId).toBe(acc.id);
    await expect(resolveTagEventAccount(legacy.id, null, 'nope')).rejects.toThrow('channel not found');
    await createLineAccount();
    expect(await resolveTagEventAccount(legacy.id)).toEqual({ accountId: null, accessToken: undefined });
  });
});
