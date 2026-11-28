import { engagementEvents, mileageEventQueue, mileageLedger, mileagePrograms, mileageRules } from '@schema';
import { describe, expect, it } from 'vite-plus/test';
import { eq } from 'void/db';
import {
  awardActivityMileage,
  enqueueEngagementEvent,
  enqueueFollowingMileageMilestones,
  postMileageEntry,
  processPendingMileageEvents,
  projectMileageEvent,
  recordEngagementEvent,
} from '../../src/server/mileage';
import { addTagToFriend } from '../../src/server/tags';
import { createFriend, testDb } from '../helpers';
import { createTag, jobContext } from './fixtures';

async function seedRule(values: Partial<typeof mileageRules.$inferInsert> & { id: string; eventType: string; amount: number }) {
  await testDb()
    .insert(mileagePrograms)
    .values({ id: 'default', code: 'default', name: 'Harnessマイル', createdAt: 'x', updatedAt: 'x' })
    .onConflictDoNothing();
  await testDb()
    .insert(mileageRules)
    .values({ programId: 'default', name: values.id, createdAt: '2026-01-01', updatedAt: '2026-01-01', ...values });
}

const ledger = () => testDb().select().from(mileageLedger);

describe('enqueueEngagementEvent', () => {
  it('idempotency_key は <source>:<eventType>:<sourceEventId>。同じ行動は何度呼んでも1行、キューも1行', async () => {
    const f = await createFriend({ userId: null });
    const input = { eventType: 'message_received', source: 'line', sourceEventId: 'log-1', friendId: f.id, subjectKey: 'k' };
    const a = await enqueueEngagementEvent(input);
    const b = await enqueueEngagementEvent(input);
    expect(b.id).toBe(a.id);
    expect(a.idempotency_key).toBe('line:message_received:log-1');
    expect(JSON.parse(a.metadata!)).toEqual({ subjectKey: 'k' });
    expect(await testDb().select().from(engagementEvents)).toHaveLength(1);
    expect(await testDb().select().from(mileageEventQueue)).toEqual([
      expect.objectContaining({ engagementEventId: a.id, status: 'pending', attempts: 0 }),
    ]);
    await expect(enqueueEngagementEvent({ ...input, friendId: 'none' })).rejects.toThrow('Mileage friend not found');
    await expect(awardActivityMileage({ ...input, friendId: 'none' })).resolves.toBeUndefined();
  });

  it('recordEngagementEvent は既存のキーなら最初の行を返す', async () => {
    const one = await recordEngagementEvent({ idempotencyKey: 'k1', eventType: 'x', source: 's' });
    const two = await recordEngagementEvent({ idempotencyKey: 'k1', eventType: 'y', source: 's' });
    expect(two).toEqual(one);
  });
});

describe('processPendingMileageEvents', () => {
  it('ルールを1回だけ当て、何度処理しても二重に付与しない', async () => {
    await seedRule({ id: 'r-msg', eventType: 'message_received', amount: 10 });
    const f = await createFriend();
    await enqueueEngagementEvent({ eventType: 'message_received', source: 'line', sourceEventId: 'm1', friendId: f.id });
    const ctx = await jobContext();
    expect(await processPendingMileageEvents(ctx)).toEqual({ claimed: 1, processed: 1, failed: 0, granted: 1 });
    expect(await processPendingMileageEvents(ctx)).toEqual({ claimed: 0, processed: 0, failed: 0, granted: 0 });
    // 同じ行動をもう一度積んでも（webhook の再送）、行動もキューも増えない
    await enqueueEngagementEvent({ eventType: 'message_received', source: 'line', sourceEventId: 'm1', friendId: f.id });
    expect(await processPendingMileageEvents(ctx)).toMatchObject({ claimed: 0 });
    const rows = await ledger();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ amount: 10, beneficiaryFriendId: f.id, mileageRuleId: 'r-msg', status: 'available' });
    expect((await testDb().select().from(mileageEventQueue))[0]!.status).toBe('processed');
  });

  it('uniquePerSubject は対象ごとに1回。倍率のタグを掛ける。dailyCapActions で止める', async () => {
    await seedRule({ id: 'r-form', eventType: 'form_submitted', amount: 100, conditions: JSON.stringify({ uniquePerSubject: true }) });
    await seedRule({ id: 'r-click', eventType: 'link_clicked', amount: 5, conditions: JSON.stringify({ dailyCapActions: 2 }) });
    const f = await createFriend();
    const gold = await createTag({ mileageMultiplierBps: 15000 });
    await testDb().insert((await import('@schema')).friendTags).values({ friendId: f.id, tagId: gold.id, assignedAt: '2026-01-01T00:00:00.000+09:00' });
    for (const id of ['s1', 's2']) {
      await enqueueEngagementEvent({ eventType: 'form_submitted', source: 'form', sourceEventId: id, friendId: f.id, subjectKey: 'form-A' });
    }
    for (const id of ['c1', 'c2', 'c3']) {
      await enqueueEngagementEvent({ eventType: 'link_clicked', source: 'tracked_link', sourceEventId: id, friendId: f.id });
    }
    await processPendingMileageEvents(await jobContext());
    const rows = await ledger();
    expect(rows.filter((r) => r.mileageRuleId === 'r-form').map((r) => r.amount)).toEqual([150]);
    expect(rows.filter((r) => r.mileageRuleId === 'r-click')).toHaveLength(2);
  });

  it('タグのマイルは同じ人とタグで1回（外して付け直しても1回）', async () => {
    const f = await createFriend();
    const tag = await createTag({ mileageReward: 30 });
    await addTagToFriend(f.id, tag.id);
    const { friendTags } = await import('@schema');
    await testDb().delete(friendTags);
    await new Promise((r) => setTimeout(r, 2));
    await addTagToFriend(f.id, tag.id);
    expect(await testDb().select().from(engagementEvents)).toHaveLength(2);
    await processPendingMileageEvents(await jobContext());
    const rows = await ledger();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ amount: 30, source: 'tag', reason: `タグ「${tag.name}」獲得` });
  });

  it('失敗した行は failed にして後回しにし、10 分止まった processing は戻す', async () => {
    const f = await createFriend();
    const event = await enqueueEngagementEvent({ eventType: 'x', source: 's', sourceEventId: '1', friendId: f.id });
    // 行動の source_event_id を消して、処理を失敗させる
    await testDb().update(engagementEvents).set({ sourceEventId: null }).where(eq(engagementEvents.id, event.id));
    const now = new Date();
    expect(await processPendingMileageEvents(await jobContext(now))).toMatchObject({ claimed: 1, failed: 1 });
    const [failed] = await testDb().select().from(mileageEventQueue);
    expect(failed).toMatchObject({ status: 'failed', attempts: 1, lastError: 'Queued mileage event has no friend or source event' });
    // 5 分後までは拾わない
    expect(await processPendingMileageEvents(await jobContext(new Date(now.getTime() + 60_000)))).toMatchObject({ claimed: 0 });
    expect(await processPendingMileageEvents(await jobContext(new Date(now.getTime() + 6 * 60_000)))).toMatchObject({ claimed: 1 });

    await testDb().update(mileageEventQueue).set({ status: 'processing', processingStartedAt: '2000-01-01T00:00:00.000+09:00', availableAt: '2000-01-01 00:00:00', attempts: 0 });
    await testDb().update(engagementEvents).set({ sourceEventId: '1' });
    expect(await processPendingMileageEvents(await jobContext())).toMatchObject({ claimed: 1, processed: 1 });
  });
});

describe('postMileageEntry と projectMileageEvent', () => {
  it('同じ冪等キーの2回目は書かずに1回目を返す。0 や受取人なしは例外', async () => {
    const f = await createFriend();
    const input = { beneficiaryFriendId: f.id, entryType: 'grant' as const, amount: 5, reason: 'r', source: 'manual', idempotencyKey: 'once' };
    const a = await postMileageEntry(input);
    const b = await postMileageEntry({ ...input, amount: 9 });
    expect(b.id).toBe(a.id);
    expect(b.amount).toBe(5);
    await expect(postMileageEntry({ ...input, amount: 0 })).rejects.toThrow('non-zero');
    await expect(postMileageEntry({ ...input, beneficiaryFriendId: null })).rejects.toThrow('beneficiary');
  });

  it('組み込みのルールは、移行で入った過去の付与（history-mile:）と同じ行動なら書かない', async () => {
    await seedRule({ id: 'builtin-message-received', eventType: 'message_received', source: 'line', amount: 1 });
    const f = await createFriend();
    await testDb().insert(mileageLedger).values({
      id: 'legacy-1',
      programId: 'default',
      beneficiaryFriendId: f.id,
      mileageRuleId: 'builtin-message-received',
      entryType: 'grant',
      amount: 1,
      reason: 'legacy',
      source: 'line',
      sourceEventId: 'log-9',
      idempotencyKey: 'history-mile:message:log-9',
      occurredAt: '2026-01-01T00:00:00.000+09:00',
      createdAt: '2026-01-01T00:00:00.000+09:00',
    });
    const { granted } = await projectMileageEvent({ eventType: 'message_received', source: 'line', sourceEventId: 'log-9', friendId: f.id });
    expect(granted.map((g) => g.id)).toEqual(['legacy-1']);
    expect(await ledger()).toHaveLength(1);
  });
});

describe('enqueueFollowingMileageMilestones', () => {
  it('登録と継続の節目を起点ごとに1回だけ積む', async () => {
    const now = new Date('2026-06-01T00:00:00.000Z');
    const started = '2026-05-01T09:00:00.000+09:00';
    await createFriend({ firstFollowedAt: started, currentFollowStartedAt: started });
    await createFriend({ firstFollowedAt: started, currentFollowStartedAt: null, isFollowing: 0 });
    const ctx = await jobContext(now);
    const first = await enqueueFollowingMileageMilestones(ctx);
    // 追従中の1人: 登録・7日・30日（31日経過）
    expect(first).toEqual({ eventsCreated: 3, queued: 3 });
    expect(await enqueueFollowingMileageMilestones(ctx)).toEqual({ eventsCreated: 0, queued: 0 });
    const types = (await testDb().select().from(engagementEvents)).map((e) => e.eventType).sort();
    expect(types).toEqual(['friend_following_30d', 'friend_following_7d', 'friend_registered']);
  });

  it('webhook の friend_registered と同じ冪等キーなので、両方の経路で積んでも1回', async () => {
    const started = '2026-05-01T09:00:00.000+09:00';
    const f = await createFriend({ firstFollowedAt: started, currentFollowStartedAt: started });
    await enqueueEngagementEvent({
      eventType: 'friend_registered',
      source: 'line_relationship',
      sourceEventId: `${f.id}:friend_registered:${started}`,
      friendId: f.id,
      subjectKey: f.id,
      occurredAt: started,
    });
    await enqueueFollowingMileageMilestones(await jobContext(new Date('2026-05-02T00:00:00.000Z')));
    const registered = (await testDb().select().from(engagementEvents)).filter((e) => e.eventType === 'friend_registered');
    expect(registered).toHaveLength(1);
  });
});

