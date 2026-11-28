// /admin/broadcasts と /admin/broadcasts?id=。
// 閲覧、下書きの作成と編集、テスト送信、削除は全員。送信と予約は owner・admin。
import { HTTPException } from 'hono/http-exception';
import { defineHandler, defineHead, type InferProps } from 'void';
import type { Href } from 'void/routes';
import { env } from 'void/env';
import { listTestRecipients } from '../../../src/server/accounts';
import {
  accountNames,
  broadcastErrorMessage,
  listActiveAccountOptions,
  listBroadcastItems,
  listPublishedEvents,
  tagNames,
} from '../../../src/server/broadcasts/admin-views';
import {
  countSegment,
  createBroadcastFromRequest,
  dedupPreview,
  deleteBroadcastFromRequest,
  getBroadcastById,
  getStoredInsight,
  isValidSegmentCondition,
  perAccountStats,
  previewCount,
  refetchInsight,
  sendBroadcastNow,
  serializeBroadcast,
  testSendBroadcast,
  updateBroadcastFromRequest,
  type SegmentCondition,
  type SendOutcome,
} from '../../../src/server/broadcasts';
import { queueKicker } from '../../../src/server/broadcasts/http';
import {
  MANAGER_ROLES,
  actionError,
  bodyString,
  pageContext,
  readActionBody,
  requireId,
  runAction,
  setActionResult,
  toJapaneseMessage,
  uploadImageFromAction,
} from '../../../src/server/delivery-admin/page';
import { validateMessageContent } from '../../../src/ui/delivery/messages';

export const head = defineHead(() => ({ title: '一斉配信' }));

export type Props = InferProps<typeof loader>;

export const LIST_TABS = ['all', 'single', 'dedup'] as const;
export type ListTab = (typeof LIST_TABS)[number];

export const loader = defineHandler(async (c) => {
  const { viewer, accountId, account } = await pageContext(c);
  const id = c.req.query('id');
  if (id) return { kind: 'detail' as const, viewer, account, id, ...(await detailData(id)) };

  const requested = c.req.query('tab');
  const tab: ListTab = LIST_TABS.find((t) => t === requested) ?? 'all';
  const [items, tags, events, accounts] = await Promise.all([
    listBroadcastItems(accountId),
    tagNames(),
    accountId ? listPublishedEvents(accountId) : Promise.resolve([]),
    listActiveAccountOptions(),
  ]);
  const counts = {
    all: items.length,
    single: items.filter((b) => b.targetType !== 'multi-account-dedup').length,
    dedup: items.filter((b) => b.targetType === 'multi-account-dedup').length,
  };
  const tagName = Object.fromEntries(tags.map((t) => [t.id, t.name]));
  const rows = items
    .filter((b) => (tab === 'single' ? b.targetType !== 'multi-account-dedup' : tab === 'dedup' ? b.targetType === 'multi-account-dedup' : true))
    .map((b) => ({ ...b, targetTagName: b.targetTagId ? (tagName[b.targetTagId] ?? null) : null }));
  return { kind: 'list' as const, viewer, accountId, account, tab, counts, rows, tags, events, accounts };
});

async function detailData(id: string) {
  const row = await getBroadcastById(id);
  const tags = await tagNames();
  if (!row) return { broadcast: null, tags, targetTagName: null, accountLabels: {}, audience: null, insight: null, perAccount: null, testRecipients: null };
  const broadcast = serializeBroadcast(row);
  const open = broadcast.status === 'draft' || broadcast.status === 'scheduled';
  const accountIds = [...(broadcast.accountIds ?? []), ...(broadcast.lineAccountId ? [broadcast.lineAccountId] : [])];
  const [accountLabels, audience, insight, perAccount, testRecipients] = await Promise.all([
    accountNames(accountIds),
    open ? previewCount(id).catch(() => null) : Promise.resolve(null),
    broadcast.status === 'sent' ? getStoredInsight(id) : Promise.resolve(null),
    broadcast.status === 'sending' || broadcast.status === 'sent' ? perAccountStats(id).catch(() => null) : Promise.resolve(null),
    broadcast.status === 'draft' && broadcast.lineAccountId ? listTestRecipients(broadcast.lineAccountId) : Promise.resolve(null),
  ]);
  return {
    broadcast,
    tags,
    targetTagName: tags.find((t) => t.id === broadcast.targetTagId)?.name ?? null,
    accountLabels,
    audience,
    insight,
    perAccount,
    testRecipients,
  };
}

// ─── action の共通 ───────────────────────────────────────────────────────────

/** 配信の処理の英語の誤りを日本語にして投げ直す */
function guarded<T>(fn: () => Promise<T>, fallback?: string): Promise<T> {
  return runAction(async () => {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof HTTPException && !error.res) {
        const text = broadcastErrorMessage(error.message);
        if (text) throw new HTTPException(error.status, { message: text });
      }
      throw error;
    }
  }, fallback);
}

/** 送信の結果。送れなかった理由は 4xx で返す（5xx は画面で内容が伏せられる） */
function raiseUnlessSent(outcome: SendOutcome): void {
  if (outcome.kind === 'sent' || outcome.kind === 'queued') return;
  if (outcome.kind === 'quota-exceeded') actionError(409, '今月の送信上限を超えるため、送信できません。上限と使用量は設定で確かめられます。');
  const text = broadcastErrorMessage(outcome.error) ?? toJapaneseMessage(outcome.error, '送信できませんでした');
  actionError(outcome.status === 400 || outcome.status === 404 || outcome.status === 409 ? outcome.status : 422, text);
}

function readConditions(raw: unknown): SegmentCondition | null {
  if (raw === null || raw === undefined) return null;
  if (!isValidSegmentCondition(raw)) actionError(400, 'セグメント条件が正しくありません。ルールの値を確かめてください。');
  return raw;
}

interface Fields {
  title: string;
  messageType: 'text' | 'image' | 'flex';
  messageContent: string;
  targetType: 'all' | 'tag' | 'multi-account-dedup';
  targetTagId: string | null;
  trackLinks: boolean;
  scheduledAt: string | null | undefined;
  accountIds: string[];
  dedupPriority: string[];
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v !== '') : [];
}

/** 作成と編集に共通の入力の検査。誤りは日本語の 400 */
function readFields(body: Record<string, unknown>): Fields {
  const title = bodyString(body, 'title').trim();
  if (!title) actionError(400, '配信タイトルを入力してください。');
  if (title.length > 100) actionError(400, '配信タイトルは 100 字以内にしてください。');
  const messageType = bodyString(body, 'messageType');
  if (messageType !== 'text' && messageType !== 'image' && messageType !== 'flex') actionError(400, 'メッセージの種類を選んでください。');
  const messageContent = bodyString(body, 'messageContent');
  const invalid = validateMessageContent(messageType, messageContent);
  if (invalid) actionError(400, invalid);
  const targetType = bodyString(body, 'targetType');
  if (targetType !== 'all' && targetType !== 'tag' && targetType !== 'multi-account-dedup') actionError(400, '配信対象を選んでください。');
  const targetTagId = bodyString(body, 'targetTagId') || null;
  if (targetType === 'tag' && !targetTagId) actionError(400, 'タグで絞り込むときは、タグを選んでください。');
  const accountIds = stringList(body.accountIds);
  if (targetType === 'multi-account-dedup' && accountIds.length === 0) actionError(400, '配信先のアカウントを1つ以上選んでください。');

  let scheduledAt: string | null | undefined;
  if (body.scheduledAt === undefined) scheduledAt = undefined;
  else if (body.scheduledAt === null || body.scheduledAt === '') scheduledAt = null;
  else {
    const at = typeof body.scheduledAt === 'string' ? new Date(body.scheduledAt) : null;
    if (!at || Number.isNaN(at.getTime())) actionError(400, '予約の日時を正しく入力してください。');
    if (at.getTime() <= Date.now()) actionError(400, '予約の日時は、今より後にしてください。');
    scheduledAt = body.scheduledAt as string;
  }
  return {
    title,
    messageType,
    messageContent,
    targetType,
    targetTagId: targetType === 'all' ? null : targetTagId,
    trackLinks: body.trackLinks !== false,
    scheduledAt,
    accountIds,
    dedupPriority: stringList(body.dedupPriority),
  };
}

export const actions = {
  /** 作成して詳細へ。`idempotencyKey`（画面を開いたときの UUID）が id になり、二重に押しても1件 */
  create: defineHandler(async (c) => {
    const { staff, accountId } = await pageContext(c);
    const body = await readActionBody(c);
    const f = readFields(body);
    if (f.scheduledAt && !MANAGER_ROLES.includes(staff.role)) actionError(403, '配信の予約はオーナーか管理者だけができます。下書きとして保存してください。');
    const dedup = f.targetType === 'multi-account-dedup';
    if (!dedup && !accountId) actionError(400, 'サイドバーで LINE アカウントを選んでから作成してください。');
    const outcome = await guarded(() =>
      createBroadcastFromRequest(staff, bodyString(body, 'idempotencyKey') || undefined, {
        title: f.title,
        messageType: f.messageType,
        messageContent: f.messageContent,
        targetType: f.targetType,
        targetTagId: f.targetTagId,
        scheduledAt: f.scheduledAt ?? null,
        lineAccountId: dedup ? null : accountId,
        trackLinks: f.messageType === 'image' ? false : f.trackLinks,
        ...(dedup ? { accountIds: f.accountIds, dedupPriority: f.dedupPriority } : {}),
      }),
    );
    return c.redirect(`/admin/broadcasts?id=${encodeURIComponent(outcome.data.id)}` as Href, 303);
  }),

  /** 下書きと予約済みの内容の編集。予約の日時を変えられるのは owner・admin だけ */
  update: defineHandler(async (c) => {
    const { staff } = await pageContext(c);
    const body = await readActionBody(c);
    const id = requireId(body);
    const f = readFields(body);
    if (f.scheduledAt !== undefined && f.scheduledAt !== null && !MANAGER_ROLES.includes(staff.role)) {
      actionError(403, '配信の予約はオーナーか管理者だけができます。');
    }
    const existing = await getBroadcastById(id);
    if (!existing) actionError(404, '配信が見つかりませんでした。一覧から開き直してください。');
    if ((existing.targetType === 'multi-account-dedup') !== (f.targetType === 'multi-account-dedup')) {
      actionError(400, '重複除外の配信と、そうでない配信の切り替えはできません。新しく作り直してください。');
    }
    await guarded(() =>
      updateBroadcastFromRequest(staff, id, {
        title: f.title,
        messageType: f.messageType,
        messageContent: f.messageContent,
        targetType: f.targetType,
        targetTagId: f.targetTagId,
        trackLinks: f.messageType === 'image' ? false : f.trackLinks,
        ...(f.scheduledAt !== undefined ? { scheduledAt: f.scheduledAt } : {}),
      }),
    );
  }),

  /** セグメント条件を保存する。空なら消す。送信はこの保存した条件を使う */
  saveSegment: defineHandler(async (c) => {
    const { staff } = await pageContext(c);
    const body = await readActionBody(c);
    const id = requireId(body);
    const conditions = readConditions(body.conditions);
    const saved = conditions && conditions.rules.length > 0 ? conditions : null;
    await guarded(() => updateBroadcastFromRequest(staff, id, { segmentConditions: saved }));
  }),

  setTrackLinks: defineHandler(async (c) => {
    const { staff } = await pageContext(c);
    const body = await readActionBody(c);
    const id = requireId(body);
    await guarded(() => updateBroadcastFromRequest(staff, id, { trackLinks: body.trackLinks === true }));
  }),

  /** 条件に合う友だち（追従中）の人数。画面のライブの数 */
  countSegment: defineHandler(async (c) => {
    await pageContext(c);
    const body = await readActionBody(c);
    const conditions = readConditions(body.conditions);
    if (!conditions) actionError(400, 'セグメント条件が正しくありません。');
    const count = await guarded(() => countSegment({ conditions, accountId: bodyString(body, 'accountId') || null }));
    setActionResult(c, { kind: 'segmentCount', count });
  }),

  /** 重複除外の試算。作成フォームで条件が変わるたびに呼ぶ */
  dedupPreview: defineHandler(async (c) => {
    await pageContext(c);
    const body = await readActionBody(c);
    const accountIds = stringList(body.accountIds);
    if (accountIds.length === 0) actionError(400, '配信先のアカウントを1つ以上選んでください。');
    const preview = await guarded(() =>
      dedupPreview({ accountIds, dedupPriority: stringList(body.dedupPriority), targetTagId: bodyString(body, 'targetTagId') || null }),
    );
    setActionResult(c, { kind: 'dedupPreview', preview });
  }),

  testSend: defineHandler(async (c) => {
    await pageContext(c);
    const id = requireId(await readActionBody(c));
    const workerUrl = env.WORKER_URL || new URL(c.req.url).origin;
    const result = await guarded(() => testSendBroadcast(id, workerUrl), 'テスト送信できませんでした');
    setActionResult(c, { kind: 'testSend', ...result });
  }),

  /** 本送信。owner・admin だけ */
  send: defineHandler(async (c) => {
    await pageContext(c, ...MANAGER_ROLES);
    const id = requireId(await readActionBody(c));
    raiseUnlessSent(await guarded(() => sendBroadcastNow(id, queueKicker(c)), '送信できませんでした'));
  }),

  fetchInsight: defineHandler(async (c) => {
    await pageContext(c);
    const id = requireId(await readActionBody(c));
    await guarded(() => refetchInsight(id), 'インサイトを取得できませんでした');
  }),

  /** 下書きと予約済みだけ削除できる */
  delete: defineHandler(async (c) => {
    await pageContext(c);
    const id = requireId(await readActionBody(c));
    const existing = await getBroadcastById(id);
    if (existing && existing.status !== 'draft' && existing.status !== 'scheduled') {
      actionError(409, '下書きと予約済みの配信だけ削除できます。');
    }
    await guarded(() => deleteBroadcastFromRequest(id), '削除できませんでした');
    setActionResult(c, { kind: 'deleted', id });
  }),

  uploadImage: defineHandler(async (c) => {
    await pageContext(c);
    await uploadImageFromAction(c);
  }),
};
