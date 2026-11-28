// LIFF からのフォーム操作（開封、途中保存、送信）。順序と文言は line-harness-oss と同じ（LIFF の画面が読む）。
//
// - LINE への送信は sendAndLog を直接使う。記録は /line-api の push と同じ形
//   （source='external'、delivery_type='push'、送ったアカウント）で、チャットを対応中にする
// - 送信元は resolveSenderForFriend。友だちのアカウントが無効かトークンが空なら、別の bot に落とさず送らない
// - 既定の「診断結果」Flex に、特定の事業者の宣伝文を入れない
// - 開封の記録は、フォームが無ければ書かない（応答は常に 200）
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

/** 計測リンクと `{{auth_url:}}` の土台。env の WORKER_URL、無ければリクエストの origin */
function workerUrlFor(requestOrigin: string): string {
  return env.WORKER_URL?.trim() || requestOrigin;
}

// ─── 開封と途中保存 ───────────────────────────────────────────────────────────

/** `POST /api/forms/:id/opened`。トークンが無くても匿名で記録する。失敗は呼び出し側で握りつぶす */
export async function recordOpenForCaller(formId: string, authorization: string | undefined): Promise<void> {
  if (!(await getFormById(formId))) return;
  const lineUserId = await verifyCallerLineUserId(authorization);
  const friend = lineUserId ? await getFriendByLineUserId(lineUserId) : null;
  await recordFormOpen({ formId, friendId: friend?.id ?? null, friendName: friend?.displayName ?? null });
}

/** `POST /api/forms/:id/partial`。`:id` は使わない。`data` の全キーを metadata に浅くマージする */
export async function savePartialAnswers(authorization: string | undefined, data: Record<string, unknown>): Promise<void> {
  const lineUserId = await verifyCallerLineUserId(authorization);
  if (!lineUserId) throw new ApiError(401, 'Unauthorized');
  const friend = await getFriendByLineUserId(lineUserId);
  if (!friend) throw new ApiError(404, 'Friend not found');
  await mergeFriendMetadata(friend.id, data);
}

// ─── 送信 ─────────────────────────────────────────────────────────────────────

export interface SubmitInput {
  formId: string;
  authorization: string | undefined;
  /** JSON として読んだ本文。読めなければ undefined */
  body: unknown;
  requestOrigin: string;
}

export interface WebhookResult {
  passed: boolean;
  data: unknown;
}

/**
 * 外部 webhook で回答を確かめる。URL の `{フィールド名}` を回答で置き換え（各キー最初の1か所）、
 * 元の URL に `{` があれば GET、無ければ回答の JSON を POST する。10 秒で打ち切る。
 * 合格は `eligible ?? data.eligible ?? success` の真偽。2xx 以外と例外は不合格
 */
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
        // 読めないヘッダは使わない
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

/**
 * 特典のテンプレート。
 * 1. 本文の trackedLinkId が実在するリンクなら、それが正（特典が無ければ null。別のキャンペーンの特典を出さない）
 * 2. 無ければ friends.first_tracked_link_id のリンクの特典
 */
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

/** 特典のメッセージ。`{displayName}` を名前に。Flex が読めなければ null */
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

/** 設定が無いときの確認メッセージ。回答を項目のラベルと値で並べた Flex */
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

/**
 * 友だちへ push し、messages_log に /line-api の push と同じ形で残し、チャットを対応中にする。
 * 再送の鍵は毎回新しい UUID
 */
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

/** 確認メッセージ。特典 > フォームの設定（変数展開と `/t` への友だちの印）> 回答の一覧 */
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

/** 失敗を記録して握りつぶす（回答の保存は止めない） */
async function settle(label: string, tasks: Array<Promise<unknown>>): Promise<void> {
  for (const result of await Promise.allSettled(tasks)) {
    if (result.status === 'rejected') console.error(`Form side-effect failed (${label}):`, result.reason);
  }
}

/**
 * `POST /api/forms/:id/submit`。検査の順はフォームの存在 → 有効 → 本文 → トークン → 友だち → 必須項目。
 * 外部 webhook は保存より先に同期で呼ぶ。不合格なら失敗の文を送り、`_webhookResult` つきで保存して終わる。
 */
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

  // ブラウザ側の確認は表示のためだけ。外部 webhook の判定は必ずサーバーで行う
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
      // ほかの副作用と並列に走らせる
      const current = (await getFriendById(friend.id)) ?? friend;
      await pushToFriend(current, [await confirmationMessage(form, current, answers, reward, workerUrl)]);
    })(),
  );
  await settle('submit', effects);

  return serializeSubmission(submission, friend.displayName);
}
