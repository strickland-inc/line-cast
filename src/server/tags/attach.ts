// タグの付与と、その副作用。
import { fireEvent } from '../events/bus';
import { getFriendById } from '../friends/friends';
import { getLineAccount, resolveDefaultLineAccount } from '../line/accounts';
import { resolveScenarioDeliveryFriend } from '../scenarios/conditions';
import { enrollFriendInScenario } from '../scenarios/enroll';
import { pushImmediateFirstStep, type ImmediatePushContext } from '../scenarios/immediate';
import { hasEnrollment, listTagAddedScenarios } from '../scenarios/repo';
import { jstNow } from '../time';
import { getLineAccountByChannelId, resolveTagEventAccount } from './account';
import { addTagToFriend, enqueueTagMileage, insertFriendTag, removeTagFromFriend } from './tags';

/** オートメーションが同じタグを外して付け直す輪で、副作用を繰り返させない */
export class TagAutomationCycleError extends Error {
  constructor() {
    super('Tag automation cycle detected: repeated side effects were skipped');
    this.name = 'TagAutomationCycleError';
  }
}

/**
 * 副作用を起こしている最中の (友だち, タグ)。tag_change のオートメーションの中で同じタグが
 * 外されて付け直されたら、副作用（マイル・登録・イベント）を繰り返さずに TagAutomationCycleError を投げる。
 * イベントバスの同じ dispatch の中での再発火止め（events/bus.ts）と同じ考え方。
 */
const inFlightTagEffects = new Set<string>();

export interface AttachTagOptions {
  /**
   * 渡すと、登録した tag_added シナリオの step 1 が今なら、cron を待たずに push する
   * （LIFF・予約の自動タグなど、友だちがその場にいる経路）。オートメーションの add_tag は渡さない
   */
  push?: ImmediatePushContext;
  /** 確かめたアカウント（OAuth・LIFF）。webhook が友だちにアカウントを書く前の穴を埋める */
  lineAccountId?: string | null;
}

/**
 * タグを付け、新しく付いたときだけ副作用を起こす（自動の経路はすべてこれを使う）。
 * 1. friend_tags に INSERT OR IGNORE。付いていれば何もせず `{ added: false }`
 * 2. マイル `tag_added` を積む
 * 3. `trigger_type='tag_added'` で `trigger_tag_id` が同じ有効なシナリオに、登録したことが無ければ登録する。
 *    `push` があれば step 1 を即時に送る（送り先とアカウントは cron と同じ決め方）
 * 4. `tag_change`（action add）を発火する。送信元のアカウントは resolveTagEventAccount で決める
 */
export async function attachTagAndFireSideEffects(
  friendId: string,
  tagId: string,
  options: AttachTagOptions = {},
): Promise<{ added: boolean }> {
  const push = options.push;
  let eventAccountId = options.lineAccountId ?? null;
  if (options.lineAccountId || push?.accountChannelId) {
    eventAccountId = (await resolveTagEventAccount(friendId, options.lineAccountId, push?.accountChannelId)).accountId;
  }

  const assignedAt = jstNow();
  if (!(await insertFriendTag(friendId, tagId, assignedAt))) return { added: false };

  const key = `${friendId}:${tagId}:add`;
  if (inFlightTagEffects.has(key)) {
    console.warn('Repeated tag automation side effects skipped within this dispatch');
    throw new TagAutomationCycleError();
  }
  inFlightTagEffects.add(key);
  try {
    await enqueueTagMileage(friendId, tagId, assignedAt);

    for (const scenario of await listTagAddedScenarios(tagId)) {
      if (await hasEnrollment(friendId, scenario.id)) continue;
      const enrollment = await enrollFriendInScenario(friendId, scenario.id);
      if (!push || !enrollment) continue;
      // 登録は UUID で結ばれた別アカウントの行に送ることがある。cron と同じ決め方で送り先を選ぶ
      const source = await getFriendById(friendId);
      const recipient = source ? await resolveScenarioDeliveryFriend(source, scenario.lineAccountId) : null;
      if (!recipient?.isFollowing) continue;
      const accountId = scenario.lineAccountId ?? recipient.lineAccountId;
      const account = accountId
        ? await getLineAccount(accountId)
        : push.accountChannelId
          ? await getLineAccountByChannelId(push.accountChannelId)
          : await resolveDefaultLineAccount();
      if (!account?.isActive || !account.channelAccessToken?.trim()) continue;
      await pushImmediateFirstStep(recipient.id, scenario.id, { ...push, accountChannelId: account.channelId }, { enrollment });
    }

    const account = await resolveTagEventAccount(friendId, eventAccountId);
    await fireEvent({ type: 'tag_change', friendId, lineAccountId: account.accountId, eventData: { tagId, action: 'add' } });
  } finally {
    inFlightTagEffects.delete(key);
  }
  return { added: true };
}

/**
 * 管理画面・API からの付与（`POST /api/friends/:id/tags`）。手での操作の合図なので、
 * 付いていても毎回 tag_change を発火する。tag_added のシナリオは登録したことが無ければ登録する（即時には送らない）。
 */
export async function attachTagFromStaff(friendId: string, tagId: string): Promise<{ added: boolean }> {
  const added = await addTagToFriend(friendId, tagId);
  for (const scenario of await listTagAddedScenarios(tagId)) {
    if (!(await hasEnrollment(friendId, scenario.id))) await enrollFriendInScenario(friendId, scenario.id);
  }
  const account = await resolveTagEventAccount(friendId);
  await fireEvent({ type: 'tag_change', friendId, lineAccountId: account.accountId, eventData: { tagId, action: 'add' } });
  return { added };
}

/** 管理画面・API からの取り外し（`DELETE /api/friends/:id/tags/:tagId`）。tag_change（action remove）を発火する */
export async function detachTagFromStaff(friendId: string, tagId: string): Promise<void> {
  await removeTagFromFriend(friendId, tagId);
  const account = await resolveTagEventAccount(friendId);
  await fireEvent({ type: 'tag_change', friendId, lineAccountId: account.accountId, eventData: { tagId, action: 'remove' } });
}
