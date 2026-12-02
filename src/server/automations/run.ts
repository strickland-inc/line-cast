import type { FiredEvent } from '../events/bus';
import { getFriendById } from '../friends/friends';
import { mergeFriendMetadata } from '../friends/metadata';
import { getLineAccount, resolveSenderForFriend } from '../line/accounts';
import { LineClient } from '../line/client';
import { LineApiError } from '../line/errors';
import { sendAndLog } from '../line/send';
import { buildMessage } from '../messages/build';
import { resolveTemplateContent } from '../messages/templates';
import { linkFriendRichMenu, unlinkFriendRichMenu } from '../richmenus/raw';
import { enrollFriendInScenario } from '../scenarios/enroll';
import { attachTagAndFireSideEffects } from '../tags/attach';
import { removeTagFromFriend } from '../tags/tags';
import {
  createAutomationLog,
  listActiveAutomationsByEvent,
  type AutomationAction,
  type AutomationRow,
} from './repo';

interface RunState {
  event: FiredEvent;
  replyToken: string | undefined;
}

export interface ActionResult {
  action: string;
  success: boolean;
  error?: string;
}

function publicEventData(eventData: Record<string, unknown>): Record<string, unknown> {
  const { replyToken: _drop, ...rest } = eventData;
  return rest;
}

export function keywordMatches(rule: { keyword: string; matchType: 'exact' | 'contains' }, text: string, normalize: boolean): boolean {
  const incoming = normalize ? text.normalize('NFKC').trim() : text;
  const keyword = normalize ? rule.keyword.normalize('NFKC').trim() : rule.keyword;
  if (normalize && !keyword) return false;
  return rule.matchType === 'exact' ? incoming === keyword : incoming.includes(keyword);
}

export function matchConditions(conditions: Record<string, unknown>, eventType: string, eventData: Record<string, unknown>): boolean {
  if (Object.keys(conditions).length === 0) return true;

  if (conditions.score_threshold !== undefined) {
    const currentScore = eventData.currentScore as number | undefined;
    if (currentScore !== undefined && currentScore < (conditions.score_threshold as number)) return false;
  }
  if (conditions.tag_id !== undefined && eventData.tagId !== conditions.tag_id) return false;

  if (conditions.keyword !== undefined) {
    const text = eventData.text as string | undefined;
    if (!text) return false;
    if (eventType === 'message_received' && typeof conditions.keyword === 'string') {
      if (!keywordMatches({ keyword: conditions.keyword, matchType: 'contains' }, text, true)) return false;
    } else if (!text.includes(conditions.keyword as string)) return false;
  }

  if (conditions.keyword_exact) {
    const text = (eventData.text as string | undefined) || '';
    if (eventType === 'message_received' && typeof conditions.keyword_exact === 'string') {
      if (!keywordMatches({ keyword: conditions.keyword_exact, matchType: 'exact' }, text, true)) return false;
    } else if (text.trim() !== conditions.keyword_exact) return false;
  }
  return true;
}

export function automationMatchesAccount(automation: Pick<AutomationRow, 'lineAccountId'>, event: Pick<FiredEvent, 'type' | 'lineAccountId'>): boolean {
  return (
    !automation.lineAccountId ||
    automation.lineAccountId === event.lineAccountId ||
    (event.type !== 'tag_change' && !event.lineAccountId)
  );
}

const NO_CREDENTIALS = 'LINE account credentials are unavailable for this action';

function param(action: AutomationAction, key: string): string | undefined {
  const value = action.params?.[key];
  return typeof value === 'string' ? value : value == null ? undefined : String(value);
}

async function resolveActionSender(event: FiredEvent, friend: { lineAccountId: string | null }): Promise<{ client: LineClient; lineAccountId: string | null }> {
  if (event.lineAccountId) {
    const account = await getLineAccount(event.lineAccountId);
    if (!account || account.isActive !== 1 || !account.channelAccessToken?.trim()) throw new Error(NO_CREDENTIALS);
    return { client: new LineClient(account.channelAccessToken), lineAccountId: account.id };
  }
  if (event.type === 'tag_change') throw new Error(NO_CREDENTIALS);
  try {
    const sender = await resolveSenderForFriend(friend);
    return { client: sender.client, lineAccountId: sender.lineAccountId };
  } catch {
    throw new Error(NO_CREDENTIALS);
  }
}

function isInvalidReplyToken(error: unknown): boolean {
  return error instanceof LineApiError && (error.status === 400 || error.responseBody.includes('Invalid reply token'));
}

async function sendMessage(action: AutomationAction, state: RunState, friendId: string): Promise<void> {
  const friend = await getFriendById(friendId);
  if (!friend) return;
  const sender = await resolveActionSender(state.event, friend);

  const resolved = await resolveTemplateContent(param(action, 'template_id'), {
    messageType: param(action, 'messageType') || 'text',
    content: param(action, 'content') ?? '',
  });
  const message = buildMessage(resolved.messageType, resolved.messageContent, param(action, 'altText'));
  const log = { source: 'automation', lineAccountId: sender.lineAccountId, templateIdAtSend: resolved.templateIdAtSend };
  const push = () =>
    sendAndLog(sender.client, { type: 'push', to: { friendId, lineUserId: friend.lineUserId }, messages: [message] }, { ...log, deliveryType: 'push' });

  const replyToken = state.replyToken;
  if (!replyToken) {
    await push();
    return;
  }
  try {
    await sendAndLog(sender.client, { type: 'reply', replyToken, to: { friendId }, messages: [message] }, { ...log, deliveryType: 'reply' });
    state.replyToken = undefined;
  } catch (error) {
    if (!isInvalidReplyToken(error)) throw error;
    state.replyToken = undefined;
    await push();
  }
}

async function sendWebhook(action: AutomationAction, state: RunState, friendId: string | null): Promise<void> {
  const url = param(action, 'url');
  if (!url) return;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ friendId, ...publicEventData(state.event.eventData) }),
  });
  await res.body?.cancel();
}

async function setMetadata(action: AutomationAction, state: RunState, friendId: string): Promise<void> {
  const text = typeof state.event.eventData.text === 'string' ? state.event.eventData.text : '';
  const escaped = JSON.stringify(text).slice(1, -1);
  const raw = (param(action, 'data') || '{}').replace(/\{\{message\}\}/g, () => escaped);
  const patch = JSON.parse(raw) as unknown;
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('set_metadata data must be a JSON object');
  await mergeFriendMetadata(friendId, patch as Record<string, unknown>, { nullDeletes: false });
}

export async function executeAction(action: AutomationAction, state: RunState): Promise<void> {
  const friendId = state.event.friendId;
  if (!friendId && action.type !== 'send_webhook') throw new Error('friendId is required for this action');

  switch (action.type) {
    case 'add_tag':
      await attachTagAndFireSideEffects(friendId!, param(action, 'tagId') ?? '', { lineAccountId: state.event.lineAccountId });
      return;
    case 'remove_tag':
      await removeTagFromFriend(friendId!, param(action, 'tagId') ?? '');
      return;
    case 'start_scenario':
      await enrollFriendInScenario(friendId!, param(action, 'scenarioId') ?? '');
      return;
    case 'send_message':
      await sendMessage(action, state, friendId!);
      return;
    case 'send_webhook':
      await sendWebhook(action, state, friendId);
      return;
    case 'switch_rich_menu':
      await linkFriendRichMenu(friendId!, param(action, 'richMenuId'));
      return;
    case 'remove_rich_menu':
      await unlinkFriendRichMenu(friendId!);
      return;
    case 'set_metadata':
      await setMetadata(action, state, friendId!);
      return;
    default:
      console.warn(`[automations] unknown action type: ${action.type}`);
  }
}

function parseList<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function processAutomations(event: FiredEvent): Promise<void> {
  let rules: AutomationRow[];
  try {
    rules = (await listActiveAutomationsByEvent(event.type)).filter((a) => automationMatchesAccount(a, event));
  } catch (error) {
    console.error('[automations] failed to load rules:', error);
    return;
  }
  const state: RunState = {
    event,
    replyToken: typeof event.eventData.replyToken === 'string' ? event.eventData.replyToken : undefined,
  };

  for (const automation of rules) {
    const conditions = parseList<Record<string, unknown>>(automation.conditions, {});
    if (!matchConditions(conditions ?? {}, event.type, event.eventData)) continue;
    const actions = parseList<AutomationAction[]>(automation.actions, []);
    const results: ActionResult[] = [];
    for (const action of Array.isArray(actions) ? actions : []) {
      try {
        await executeAction(action, state);
        results.push({ action: action.type, success: true });
      } catch (error) {
        results.push({ action: action.type, success: false, error: error instanceof Error ? error.message : String(error) });
      }
    }
    const allSuccess = results.every((r) => r.success);
    const anySuccess = results.some((r) => r.success);
    try {
      await createAutomationLog({
        automationId: automation.id,
        friendId: event.friendId,
        eventData: publicEventData(event.eventData),
        actionsResult: results,
        status: allSuccess ? 'success' : anySuccess ? 'partial' : 'failed',
      });
    } catch (error) {
      console.error(`[automations] log write failed for ${automation.id}:`, error);
    }
  }
}
