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

export class TagAutomationCycleError extends Error {
  constructor() {
    super('Tag automation cycle detected: repeated side effects were skipped');
    this.name = 'TagAutomationCycleError';
  }
}

const inFlightTagEffects = new Set<string>();

export interface AttachTagOptions {
  push?: ImmediatePushContext;
  lineAccountId?: string | null;
}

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

export async function attachTagFromStaff(friendId: string, tagId: string): Promise<{ added: boolean }> {
  const added = await addTagToFriend(friendId, tagId);
  for (const scenario of await listTagAddedScenarios(tagId)) {
    if (!(await hasEnrollment(friendId, scenario.id))) await enrollFriendInScenario(friendId, scenario.id);
  }
  const account = await resolveTagEventAccount(friendId);
  await fireEvent({ type: 'tag_change', friendId, lineAccountId: account.accountId, eventData: { tagId, action: 'add' } });
  return { added };
}

export async function detachTagFromStaff(friendId: string, tagId: string): Promise<void> {
  await removeTagFromFriend(friendId, tagId);
  const account = await resolveTagEventAccount(friendId);
  await fireEvent({ type: 'tag_change', friendId, lineAccountId: account.accountId, eventData: { tagId, action: 'remove' } });
}
