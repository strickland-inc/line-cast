import { trackedLinks } from '@schema';
import { db, eq } from 'void/db';
import { env } from 'void/env';
import { createChat, getChatByFriendId, updateChat } from '../chats/state';
import { getFriendById, getFriendByLineUserId, mergeFriendMetadata, resolveFriendMetadata, type FriendRow } from '../friends';
import { ApiError } from '../http';
import { resolveSenderForFriend, sendAndLog, type Message } from '../line';
import { appendFriendToTrackedLinks, buildMessage, expandVariables, getMessageTemplateById, type MessageTemplateRow } from '../messages';
import { awardActivityMileage } from '../mileage';
import { enrollFriendInScenario } from '../scenarios';
import { attachTagAndFireSideEffects } from '../tags';
import { jstNow } from '../time';
import { verifyCallerLineUserId } from './liff';
import { createFormSubmission, getFormById, recordFormOpen, serializeSubmission, type FormField, type FormRow } from './repo';

const WEBHOOK_TIMEOUT_MS = 10_000;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function workerUrlFor(requestOrigin: string): string {
  return env.WORKER_URL?.trim() || requestOrigin;
}

export async function recordOpenForCaller(formId: string, authorization: string | undefined): Promise<void> {
  if (!(await getFormById(formId))) return;
  const lineUserId = await verifyCallerLineUserId(authorization);
  const friend = lineUserId ? await getFriendByLineUserId(lineUserId) : null;
  await recordFormOpen({ formId, friendId: friend?.id ?? null, friendName: friend?.displayName ?? null });
}

export async function savePartialAnswers(authorization: string | undefined, data: Record<string, unknown>): Promise<void> {
  const lineUserId = await verifyCallerLineUserId(authorization);
  if (!lineUserId) throw new ApiError(401, 'Unauthorized');
  const friend = await getFriendByLineUserId(lineUserId);
  if (!friend) throw new ApiError(404, 'Friend not found');
  await mergeFriendMetadata(friend.id, data);
}

export interface SubmitInput {
  formId: string;
  authorization: string | undefined;
  body: unknown;
  requestOrigin: string;
}

export interface WebhookResult {
  passed: boolean;
  data: unknown;
}

export async function callFormWebhook(form: FormRow, submission: Record<string, unknown>): Promise<WebhookResult> {
  if (!form.onSubmitWebhookUrl) return { passed: true, data: null };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);
  try {
    let url = form.onSubmitWebhookUrl;
    for (const [key, value] of Object.entries(submission)) {
      url = url.replace(`{${key}}`, () => encodeURIComponent(String(value ?? '')));
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (form.onSubmitWebhookHeaders) {
      try {
        const parsed: unknown = JSON.parse(form.onSubmitWebhookHeaders);
        if (isPlainObject(parsed)) for (const [k, v] of Object.entries(parsed)) headers[k] = String(v);
      } catch {
      }
    }
    const isGet = form.onSubmitWebhookUrl.includes('{');
    const res = await fetch(url, {
      method: isGet ? 'GET' : 'POST',
      headers,
      signal: controller.signal,
      ...(isGet ? {} : { body: JSON.stringify(submission) }),
    });
    if (!res.ok) {
      await res.body?.cancel();
      return { passed: false, data: { error: `HTTP ${res.status}` } };
    }
    const data = (await res.json()) as Record<string, unknown>;
    const nested = isPlainObject(data.data) ? data.data : undefined;
    const eligible = data.eligible ?? nested?.eligible ?? data.success;
    return { passed: Boolean(eligible), data };
  } catch (error) {
    console.error('Form webhook error:', error);
    return { passed: false, data: { error: String(error) } };
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveRewardTemplate(friend: FriendRow, requestedTrackedLinkId: string | null): Promise<MessageTemplateRow | null> {
  const linkReward = async (id: string) => {
    const [link] = await db.select({ rewardTemplateId: trackedLinks.rewardTemplateId }).from(trackedLinks).where(eq(trackedLinks.id, id)).limit(1);
    return link ?? null;
  };
  if (requestedTrackedLinkId) {
    const link = await linkReward(requestedTrackedLinkId);
    if (link) return link.rewardTemplateId ? getMessageTemplateById(link.rewardTemplateId) : null;
  }
  if (friend.firstTrackedLinkId) {
    const link = await linkReward(friend.firstTrackedLinkId);
    if (link?.rewardTemplateId) return getMessageTemplateById(link.rewardTemplateId);
  }
  return null;
}

export function buildRewardMessage(template: MessageTemplateRow | null, displayName: string | null): Message | null {
  if (!template) return null;
  const name = displayName ?? '';
  if (template.messageType === 'text') {
    return { type: 'text', text: template.messageContent.replaceAll('{displayName}', () => name) };
  }
  const escaped = JSON.stringify(name).slice(1, -1);
  try {
    return { type: 'flex', altText: template.name, contents: JSON.parse(template.messageContent.replaceAll('{displayName}', () => escaped)) };
  } catch {
    return null;
  }
}

export function buildAnswerSummaryFlex(form: FormRow, friend: FriendRow, answers: Record<string, unknown>): Message {
  let fields: FormField[] = [];
  try {
    const parsed: unknown = JSON.parse(form.fields || '[]');
    if (Array.isArray(parsed)) fields = parsed as FormField[];
  } catch {
    fields = [];
  }
  const rows = Object.entries(answers).map(([key, value]) => {
    const label = fields.find((f) => f?.name === key)?.label || key;
    const text = Array.isArray(value) ? value.join(', ') : value !== null && value !== undefined && value !== '' ? String(value) : '-';
    return {
      type: 'box',
      layout: 'vertical',
      margin: 'md',
      contents: [
        { type: 'text', text: label, size: 'xxs', color: '#64748b' },
        { type: 'text', text, size: 'sm', color: '#1e293b', weight: 'bold', wrap: true },
      ],
    };
  });
  const bubble = {
    type: 'bubble',
    size: 'giga',
    header: {
      type: 'box',
      layout: 'vertical',
      contents: [
        { type: 'text', text: '診断結果', size: 'lg', weight: 'bold', color: '#1e293b' },
        { type: 'text', text: `${friend.displayName || ''}さんの回答`, size: 'xs', color: '#64748b', margin: 'sm' },
      ],
      paddingAll: '20px',
      backgroundColor: '#f0fdf4',
    },
    body: { type: 'box', layout: 'vertical', contents: rows, paddingAll: '20px' },
  };
  return buildMessage('flex', JSON.stringify(bubble));
}

function joinUrlFlex(joinUrl: string): Message {
  return {
    type: 'flex',
    altText: 'ヒアリングの準備ができました',
    contents: {
      type: 'bubble',
      header: {
        type: 'box',
        layout: 'vertical',
        contents: [{ type: 'text', text: 'ヒアリングの準備ができました', size: 'md', weight: 'bold', color: '#1e293b' }],
        paddingAll: '20px',
        backgroundColor: '#f0f9ff',
      },
      body: {
        type: 'box',
        layout: 'vertical',
        contents: [
          { type: 'text', text: 'アンケートありがとうございます。続けて短いヒアリングにご協力ください。', size: 'sm', color: '#475569', wrap: true },
        ],
        paddingAll: '20px',
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        contents: [{ type: 'button', style: 'primary', color: '#4CAF50', action: { type: 'uri', label: 'ヒアリングを始める', uri: joinUrl } }],
        paddingAll: '16px',
      },
    },
  };
}

export async function pushToFriend(friend: FriendRow, messages: Message[]): Promise<void> {
  const sender = await resolveSenderForFriend(friend);
  await sendAndLog(
    sender.client,
    { type: 'push', to: { friendId: friend.id, lineUserId: friend.lineUserId }, messages, retryKey: crypto.randomUUID() },
    { source: 'external', deliveryType: 'push', lineAccountId: sender.lineAccountId },
  );
  const chat = (await getChatByFriendId(friend.id)) ?? (await createChat({ friendId: friend.id }));
  await updateChat(chat.id, { status: 'in_progress', lastMessageAt: jstNow() });
}

async function confirmationMessage(
  form: FormRow,
  friend: FriendRow,
  answers: Record<string, unknown>,
  reward: MessageTemplateRow | null,
  workerUrl: string,
): Promise<Message> {
  const rewardMessage = buildRewardMessage(reward, friend.displayName);
  if (rewardMessage) return rewardMessage;
  if (form.onSubmitMessageType && form.onSubmitMessageContent) {
    const sender = await resolveSenderForFriend(friend);
    const expanded = expandVariables(
      form.onSubmitMessageContent,
      {
        id: friend.id,
        displayName: friend.displayName,
        userId: friend.userId,
        refCode: friend.refCode,
        metadata: await resolveFriendMetadata(friend),
      },
      { workerUrl, messageType: form.onSubmitMessageType, liffId: sender.account?.liffId ?? null },
    );
    const decorated = await appendFriendToTrackedLinks(expanded, workerUrl, friend.id);
    return buildMessage(form.onSubmitMessageType, decorated);
  }
  return buildAnswerSummaryFlex(form, friend, answers);
}

async function settle(label: string, tasks: Array<Promise<unknown>>): Promise<void> {
  for (const result of await Promise.allSettled(tasks)) {
    if (result.status === 'rejected') console.error(`Form side-effect failed (${label}):`, result.reason);
  }
}

export async function submitForm(input: SubmitInput) {
  const form = await getFormById(input.formId);
  if (!form) throw new ApiError(404, 'Form not found');
  if (!form.isActive) throw new ApiError(400, 'This form is no longer accepting responses');

  if (input.body === undefined) throw new ApiError(400, 'Invalid JSON body');
  const body = isPlainObject(input.body) ? input.body : {};
  if (body.data !== undefined && !isPlainObject(body.data)) throw new ApiError(400, 'data must be an object');
  const answers: Record<string, unknown> = { ...((body.data as Record<string, unknown> | undefined) ?? {}) };
  const trackedLinkId = typeof body.trackedLinkId === 'string' && body.trackedLinkId ? body.trackedLinkId : null;

  const lineUserId = await verifyCallerLineUserId(input.authorization);
  if (!lineUserId) throw new ApiError(401, 'Unauthorized');
  const friend = await getFriendByLineUserId(lineUserId);
  if (!friend) throw new ApiError(404, 'Friend not found');

  let fields: FormField[] = [];
  try {
    const parsed: unknown = JSON.parse(form.fields || '[]');
    if (Array.isArray(parsed)) fields = parsed as FormField[];
  } catch {
    fields = [];
  }
  for (const field of fields) {
    if (!field?.required) continue;
    const value = answers[field.name];
    if (value === undefined || value === null || value === '') throw new ApiError(400, `${field.label} は必須項目です`);
  }

  delete answers._webhookVerified;
  delete answers._skipWebhook;

  let webhookData: Record<string, unknown> | null = null;
  if (form.onSubmitWebhookUrl) {
    const result = await callFormWebhook(form, answers);
    webhookData = isPlainObject(result.data) ? result.data : null;
    if (!result.passed) {
      if (form.onSubmitWebhookFailMessage) {
        await settle('webhook fail message', [pushToFriend(friend, [{ type: 'text', text: form.onSubmitWebhookFailMessage }])]);
      }
      const submission = await createFormSubmission({ formId: form.id, friendId: friend.id, data: { ...answers, _webhookResult: result.data } });
      return { ...serializeSubmission(submission, friend.displayName), webhookPassed: false, webhookData: result.data };
    }
  }

  const submission = await createFormSubmission({ formId: form.id, friendId: friend.id, data: answers });
  await awardActivityMileage({
    eventType: 'form_submitted',
    source: 'form',
    sourceEventId: submission.id,
    friendId: friend.id,
    subjectKey: form.id,
    metadata: { formId: form.id, formName: form.name },
    occurredAt: submission.createdAt,
  });

  const workerUrl = workerUrlFor(input.requestOrigin);
  const reward = await resolveRewardTemplate(friend, trackedLinkId);
  const effects: Array<Promise<unknown>> = [];
  if (form.saveToMetadata) effects.push(mergeFriendMetadata(friend.id, answers));
  if (form.onSubmitTagId) effects.push(attachTagAndFireSideEffects(friend.id, form.onSubmitTagId, { push: { workerUrl } }));
  if (form.onSubmitScenarioId) effects.push(enrollFriendInScenario(friend.id, form.onSubmitScenarioId));
  if (webhookData?.join_url) effects.push(pushToFriend(friend, [joinUrlFlex(String(webhookData.join_url))]));
  effects.push(
    (async () => {
      const current = (await getFriendById(friend.id)) ?? friend;
      await pushToFriend(current, [await confirmationMessage(form, current, answers, reward, workerUrl)]);
    })(),
  );
  await settle('submit', effects);

  return serializeSubmission(submission, friend.displayName);
}
