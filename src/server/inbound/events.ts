import { entryRoutes, messagesLog } from '@schema';
import { and, db, eq } from 'void/db';
import { matchAndReply } from '../autoreplies/match';
import { upsertChatOnMessage } from '../chats/state';
import { fireEvent } from '../events/bus';
import {
  ensureFriendForWebhookUser,
  getFriendById,
  recordFollow,
  recordUnfollow,
  type FriendRow,
} from '../friends';
import type { LineClient } from '../line/client';
import { sendAndLog } from '../line/send';
import type { FollowEvent, MessageEvent, PostbackEvent, WebhookEvent } from '../line/types';
import { buildMessage, getMessageTemplateById } from '../messages';
import { awardActivityMileage } from '../mileage/events';
import { enrollFriendInScenario, listFriendAddScenarios, pushImmediateFirstStep } from '../scenarios';
import { jstNow } from '../time';
import { nonTextLabel, stickerContent, storeIncomingImage, type ImageBucket, type IncomingNonText } from './content';

export interface InboundContext {
  client: LineClient;
  lineAccountId: string | null;
  workerUrl: string;
  liffUrl?: string;
  images?: ImageBucket;
}

export const inboundTiming = { refCodeRetries: 5, refCodeRetryDelayMs: 200 };

type EntryRouteRow = typeof entryRoutes.$inferSelect;

function userIdOf(event: WebhookEvent): string | null {
  return event.source.type === 'user' ? event.source.userId : null;
}

async function insertIncomingLog(input: {
  friendId: string;
  messageType: string;
  content: string;
  source: 'user' | 'postback';
  lineAccountId: string | null;
  createdAt?: string;
}): Promise<string> {
  const id = crypto.randomUUID();
  await db.insert(messagesLog).values({
    id,
    friendId: input.friendId,
    direction: 'incoming',
    messageType: input.messageType,
    content: input.content,
    source: input.source,
    lineAccountId: input.lineAccountId,
    createdAt: input.createdAt ?? jstNow(),
  });
  return id;
}

async function friendForMessage(ctx: InboundContext, lineUserId: string): Promise<FriendRow> {
  return ensureFriendForWebhookUser({
    lineUserId,
    lineAccountId: ctx.lineAccountId,
    fetchProfile: () => ctx.client.getProfile(lineUserId),
  });
}

export async function handleWebhookEvent(ctx: InboundContext, event: WebhookEvent): Promise<void> {
  const lineUserId = userIdOf(event);
  if (!lineUserId) return;
  switch (event.type) {
    case 'follow':
      return handleFollow(ctx, event, lineUserId);
    case 'unfollow':
      return recordUnfollow(lineUserId);
    case 'postback':
      return handlePostback(ctx, event, lineUserId);
    case 'message':
      return event.message.type === 'text'
        ? handleTextMessage(ctx, event, lineUserId, event.message.text)
        : handleNonTextMessage(ctx, event, lineUserId);
    default:
      return;
  }
}

async function findEntryRoute(refCode: string): Promise<EntryRouteRow | null> {
  const [row] = await db
    .select()
    .from(entryRoutes)
    .where(and(eq(entryRoutes.refCode, refCode), eq(entryRoutes.isActive, 1)))
    .limit(1);
  return row ?? null;
}

async function waitForRefCode(friend: FriendRow): Promise<string | null> {
  if (friend.refCode) return friend.refCode;
  for (let attempt = 0; attempt < inboundTiming.refCodeRetries; attempt++) {
    if (inboundTiming.refCodeRetryDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, inboundTiming.refCodeRetryDelayMs));
    }
    const refreshed = await getFriendById(friend.id);
    if (refreshed?.refCode) return refreshed.refCode;
  }
  return null;
}

async function handleFollow(ctx: InboundContext, event: FollowEvent, lineUserId: string): Promise<void> {
  let profile: Awaited<ReturnType<LineClient['getProfile']>> | null = null;
  try {
    profile = await ctx.client.getProfile(lineUserId);
  } catch (error) {
    console.error('[webhook] profile lookup failed on follow', lineUserId, error);
  }
  const { friend } = await recordFollow({
    lineUserId,
    displayName: profile?.displayName ?? null,
    pictureUrl: profile?.pictureUrl ?? null,
    statusMessage: profile?.statusMessage ?? null,
    lineAccountId: ctx.lineAccountId,
  });

  const firstFollowedAt = friend.firstFollowedAt ?? friend.createdAt;
  await awardActivityMileage({
    eventType: 'friend_registered',
    source: 'line_relationship',
    sourceEventId: `${friend.id}:friend_registered:${firstFollowedAt}`,
    friendId: friend.id,
    subjectKey: friend.id,
    metadata: { lineAccountId: ctx.lineAccountId },
    occurredAt: firstFollowedAt,
  });

  const refCode = await waitForRefCode(friend);
  const route = refCode ? await findEntryRoute(refCode) : null;
  const runAccountScenarios = !route || route.runAccountFriendAddScenarios !== 0;
  const pushContext = { workerUrl: ctx.workerUrl };

  if (runAccountScenarios) {
    for (const scenario of await listFriendAddScenarios(ctx.lineAccountId)) {
      try {
        const enrollment = await enrollFriendInScenario(friend.id, scenario.id);
        if (!enrollment) continue;
        await pushImmediateFirstStep(friend.id, scenario.id, pushContext, {
          enrollment,
          reply: { client: ctx.client, replyToken: event.replyToken },
          skipCooldown: true,
        });
      } catch (error) {
        console.error('[webhook] friend_add scenario failed', scenario.id, error);
      }
    }
  }

  if (route) await applyEntryRouteOnFollow(ctx, route, friend, lineUserId, pushContext);

  await fireEvent({
    type: 'friend_add',
    friendId: friend.id,
    lineAccountId: ctx.lineAccountId,
    eventData: { displayName: friend.displayName },
  });
}

async function applyEntryRouteOnFollow(
  ctx: InboundContext,
  route: EntryRouteRow,
  friend: FriendRow,
  lineUserId: string,
  pushContext: { workerUrl: string },
): Promise<void> {
  if (route.introTemplateId) {
    try {
      const template = await getMessageTemplateById(route.introTemplateId);
      if (template) {
        await sendAndLog(
          ctx.client,
          {
            type: 'push',
            to: { friendId: friend.id, lineUserId },
            messages: [buildMessage(template.messageType, template.messageContent)],
            retryKey: crypto.randomUUID(),
          },
          { source: 'entry_route', lineAccountId: ctx.lineAccountId },
        );
      }
    } catch (error) {
      console.error('[webhook] entry route intro push failed', route.id, error);
    }
  }
  if (route.scenarioId) {
    try {
      const enrollment = await enrollFriendInScenario(friend.id, route.scenarioId);
      if (enrollment) await pushImmediateFirstStep(friend.id, route.scenarioId, pushContext, { enrollment });
    } catch (error) {
      console.error('[webhook] entry route scenario failed', route.id, error);
    }
  }
}

async function handlePostback(ctx: InboundContext, event: PostbackEvent, lineUserId: string): Promise<void> {
  const friend = await friendForMessage(ctx, lineUserId);
  const data = event.postback.data;
  try {
    await insertIncomingLog({ friendId: friend.id, messageType: 'text', content: data, source: 'postback', lineAccountId: ctx.lineAccountId });
  } catch (error) {
    console.error('[webhook] incoming postback log failed', error);
  }
  const { matched, replyTokenConsumed } = await matchAndReply(ctx.client, friend, data, event.replyToken, {
    lineAccountId: ctx.lineAccountId,
    inputKind: 'postback',
    workerUrl: ctx.workerUrl,
    liffUrl: ctx.liffUrl,
  });
  await fireEvent({
    type: 'postback_received',
    friendId: friend.id,
    lineAccountId: ctx.lineAccountId,
    eventData: { text: data, matched, ...(replyTokenConsumed ? {} : { replyToken: event.replyToken }) },
  });
}

async function handleTextMessage(ctx: InboundContext, event: MessageEvent, lineUserId: string, text: string): Promise<void> {
  const friend = await friendForMessage(ctx, lineUserId);
  const now = jstNow();
  const logId = await insertIncomingLog({
    friendId: friend.id,
    messageType: 'text',
    content: text,
    source: 'user',
    lineAccountId: ctx.lineAccountId,
    createdAt: now,
  });
  await awardActivityMileage({
    eventType: 'message_received',
    source: 'line',
    sourceEventId: logId,
    friendId: friend.id,
    metadata: { messageType: 'text' },
    occurredAt: now,
  });

  const { matched, replyTokenConsumed } = await matchAndReply(ctx.client, friend, text, event.replyToken, {
    lineAccountId: ctx.lineAccountId,
    inputKind: 'text',
    workerUrl: ctx.workerUrl,
    liffUrl: ctx.liffUrl,
  });
  if (!matched) await upsertChatOnMessage(friend.id);

  await fireEvent({
    type: 'message_received',
    friendId: friend.id,
    lineAccountId: ctx.lineAccountId,
    eventData: { text, matched, ...(replyTokenConsumed ? {} : { replyToken: event.replyToken }) },
  });
}

async function handleNonTextMessage(ctx: InboundContext, event: MessageEvent, lineUserId: string): Promise<void> {
  const friend = await friendForMessage(ctx, lineUserId);
  const message = event.message as IncomingNonText;
  let content = nonTextLabel(message);
  if (message.type === 'sticker') {
    const sticker = stickerContent(message as Record<string, unknown>);
    if (sticker) content = JSON.stringify(sticker);
  }
  if (message.type === 'image' && ctx.images) {
    const refs = await storeIncomingImage({
      client: ctx.client,
      bucket: ctx.images,
      workerUrl: ctx.workerUrl,
      accountId: ctx.lineAccountId,
      messageId: message.id,
    });
    if (refs) content = JSON.stringify(refs);
  }
  const logId = await insertIncomingLog({
    friendId: friend.id,
    messageType: message.type,
    content,
    source: 'user',
    lineAccountId: ctx.lineAccountId,
  });
  await awardActivityMileage({
    eventType: 'message_received',
    source: 'line',
    sourceEventId: logId,
    friendId: friend.id,
    metadata: { messageType: message.type },
  });
  await upsertChatOnMessage(friend.id);
}
