import type { FriendRow } from '../friends/friends';
import { LineApiError } from '../line/errors';
import { resolveFriendMetadata } from '../friends/metadata';
import type { Message } from '../line/types';
import { buildMessage } from '../messages/build';
import { resolveStepContent } from '../messages/templates';
import { decorateForFriendPush } from '../messages/tracking';
import { expandVariables } from '../messages/variables';
import type { ScenarioStepRow } from './repo';

export interface PreparedStep {
  message: Message;
  templateIdAtSend: string | null;
}

export interface PrepareStepInput {
  friend: FriendRow;
  step: Pick<ScenarioStepRow, 'templateId' | 'messageType' | 'messageContent'>;
  liffId: () => Promise<string | null>;
  linkAccountId: string | null;
  workerUrl: string | undefined;
}

export async function prepareStepMessage(input: PrepareStepInput): Promise<PreparedStep> {
  const resolved = await resolveStepContent(input.step);
  const metadata = await resolveFriendMetadata(input.friend);
  let liffId: string | null = null;
  if (resolved.messageContent.includes('{{form_url:')) {
    try {
      liffId = await input.liffId();
    } catch {
      liffId = null;
    }
  }
  const expanded = expandVariables(
    resolved.messageContent,
    { id: input.friend.id, displayName: input.friend.displayName, userId: input.friend.userId, refCode: input.friend.refCode, metadata },
    { workerUrl: input.workerUrl, messageType: resolved.messageType, liffId },
  );
  const decorated = await decorateForFriendPush(resolved.messageType, expanded, input.workerUrl, {
    lineAccountId: input.linkAccountId,
    friendId: input.friend.id,
  });
  return { message: buildMessage(decorated.messageType, decorated.content), templateIdAtSend: resolved.templateIdAtSend };
}

export function isPermanentLineDeliveryError(error: unknown): boolean {
  return error instanceof LineApiError && error.status >= 400 && error.status < 500 && ![408, 409, 429].includes(error.status);
}
