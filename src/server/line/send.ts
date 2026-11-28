// LINE へ送る経路はすべて sendAndLog を通す。送れたら必ず messages_log に残す。
import { friends, lineAccounts, messagesLog } from '@schema';
import { and, db, eq, isNull, or } from 'void/db';
import { jstNow } from '../time';
import type { LineClient, SendResult } from './client';
import type { Message, NarrowcastFilter, NarrowcastRecipient } from './types';

export type DeliveryType = 'push' | 'reply' | 'test';

/** 受け取る友だち。friendId は messages_log に、lineUserId は LINE に渡す */
export interface Recipient {
  friendId: string;
  lineUserId: string;
}

export type SendRequest =
  | {
      type: 'push';
      to: Recipient;
      messages: Message[];
      retryKey?: string;
      notificationDisabled?: boolean;
      customAggregationUnits?: string[];
    }
  | {
      type: 'reply';
      replyToken: string;
      /** reply の相手（webhook のイベントの送り主） */
      to: { friendId: string };
      messages: Message[];
      notificationDisabled?: boolean;
    }
  | {
      type: 'multicast';
      /** 1 回 500 人まで。それより多いときは呼び出し側で分ける */
      to: Recipient[];
      messages: Message[];
      retryKey?: string;
      notificationDisabled?: boolean;
      customAggregationUnits?: string[];
    }
  | {
      type: 'narrowcast';
      messages: Message[];
      recipient?: NarrowcastRecipient;
      filter?: NarrowcastFilter;
      limit?: { max?: number; upToRemainingQuota?: boolean };
      /** 記録する友だち。LINE は宛先を返さないので、呼び出し側が狙った友だちを渡す */
      logFriendIds: string[];
      retryKey?: string;
      notificationDisabled?: boolean;
    }
  | {
      type: 'broadcast';
      messages: Message[];
      /** 記録する友だち。broadcast の対象の範囲は followersForBroadcastLog() で引ける */
      logFriendIds: string[];
      retryKey?: string;
      notificationDisabled?: boolean;
    };

export interface LogOptions {
  /**
   * 送った経路。line-harness-oss と同じ値: `manual`（管理画面の個別送信）、`scenario`、`broadcast`、
   * `auto_reply`、`automation`、`reminder`、`external`（プロキシ経由）など
   */
  source: string;
  /**
   * 省略すると reply は `reply`、それ以外は NULL。
   * プロキシ経由と自動化の push は `push`、テスト配信は `test` を渡す。
   * 自前の月間上限は `NULL` と `push` を数え、`reply` と `test` を数えない。
   */
  deliveryType?: DeliveryType | null;
  lineAccountId?: string | null;
  broadcastId?: string | null;
  scenarioStepId?: string | null;
  templateIdAtSend?: string | null;
  /** 記録する本文。省略すると送ったメッセージ（計測リンクに変えた後）を記録する */
  logMessages?: Message[];
}

export interface SendAndLogResult extends SendResult {
  /** 書いた messages_log の id（宛先 × メッセージの順） */
  logIds: string[];
  /** 記録に失敗したとき、その例外。送信は済んでいるので投げない */
  logError?: unknown;
}

const MAX_MESSAGES = 5;
const MAX_MULTICAST = 500;
// D1 は 1 文の bind が 100 個まで。messages_log は 12 列なので 8 行ずつ
const ROWS_PER_INSERT = 8;
const STATEMENTS_PER_BATCH = 50;

export function messageToLogPayload(message: Message): { messageType: string; content: string } {
  if (message.type === 'text') return { messageType: 'text', content: message.text };
  if (message.type === 'flex') return { messageType: 'flex', content: JSON.stringify(message.contents) };
  if (message.type === 'image') {
    return {
      messageType: 'image',
      content: JSON.stringify({ originalContentUrl: message.originalContentUrl, previewImageUrl: message.previewImageUrl }),
    };
  }
  return { messageType: message.type, content: JSON.stringify(message) };
}

/**
 * LINE へ送り、送れたら messages_log に outgoing で残す。
 * - 送信が失敗したら投げる（LineApiError、月間上限なら LineMonthlyLimitError）。記録はしない
 * - 送れたあとの記録の失敗は投げずに `logError` で返す。投げると呼び出し側が再送して二重送信になるため
 * - 再送の鍵つきで 409（受け付け済み）が返ったときも、成功として記録する
 */
export async function sendAndLog(client: LineClient, request: SendRequest, log: LogOptions): Promise<SendAndLogResult> {
  if (request.messages.length === 0 || request.messages.length > MAX_MESSAGES) {
    throw new RangeError(`messages must have 1 to ${MAX_MESSAGES} items`);
  }

  let result: SendResult;
  let friendIds: string[];
  let defaultDelivery: DeliveryType | null = null;

  switch (request.type) {
    case 'push':
      result = await client.push(request.to.lineUserId, request.messages, request);
      friendIds = [request.to.friendId];
      break;
    case 'reply':
      result = await client.reply(request.replyToken, request.messages, request);
      friendIds = [request.to.friendId];
      defaultDelivery = 'reply';
      break;
    case 'multicast': {
      if (request.to.length === 0 || request.to.length > MAX_MULTICAST) {
        throw new RangeError(`multicast must have 1 to ${MAX_MULTICAST} recipients`);
      }
      const userIds = [...new Set(request.to.map((r) => r.lineUserId))];
      result = await client.multicast(userIds, request.messages, request);
      friendIds = [...new Set(request.to.map((r) => r.friendId))];
      break;
    }
    case 'narrowcast':
      result = await client.narrowcast(
        request.messages,
        { recipient: request.recipient, filter: request.filter, limit: request.limit },
        request,
      );
      friendIds = [...new Set(request.logFriendIds)];
      break;
    case 'broadcast':
      result = await client.broadcast(request.messages, request);
      friendIds = [...new Set(request.logFriendIds)];
      break;
  }

  const deliveryType = log.deliveryType === undefined ? defaultDelivery : log.deliveryType;
  const payloads = (log.logMessages ?? request.messages).map(messageToLogPayload);
  const createdAt = jstNow();
  const rows: Array<typeof messagesLog.$inferInsert> = friendIds.flatMap((friendId) =>
    payloads.map((p) => ({
      id: crypto.randomUUID(),
      friendId,
      direction: 'outgoing' as const,
      messageType: p.messageType,
      content: p.content,
      broadcastId: log.broadcastId ?? null,
      scenarioStepId: log.scenarioStepId ?? null,
      templateIdAtSend: log.templateIdAtSend ?? null,
      deliveryType,
      source: log.source,
      lineAccountId: log.lineAccountId ?? null,
      createdAt,
    })),
  );

  try {
    await insertLogRows(rows);
    return { ...result, logIds: rows.map((r) => r.id) };
  } catch (logError) {
    console.error(`[line] ${request.type} sent but messages_log write failed`, logError);
    return { ...result, logIds: [], logError };
  }
}

async function insertLogRows(rows: Array<typeof messagesLog.$inferInsert>): Promise<void> {
  if (rows.length === 0) return;
  const statements = [];
  for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
    statements.push(db.insert(messagesLog).values(rows.slice(i, i + ROWS_PER_INSERT)));
  }
  for (let i = 0; i < statements.length; i += STATEMENTS_PER_BATCH) {
    const [first, ...rest] = statements.slice(i, i + STATEMENTS_PER_BATCH);
    await db.batch([first!, ...rest]);
  }
}

/**
 * broadcast を記録する友だち。
 * LINE の broadcast は 1 つのチャネルの友だち全員に届く。
 * - 有効なアカウントが 1 つ以下: そのアカウントの友だちと、line_account_id が NULL の古い行（アカウント不明なら全員）
 * - 2 つ以上でアカウントが分かる: そのアカウントの友だちと、NULL の古い行
 * - 2 つ以上で env のトークン（アカウント不明）: 宛先が分からないので null（記録できない）
 */
export async function followersForBroadcastLog(lineAccountId: string | null): Promise<string[] | null> {
  const active = await db.select({ id: lineAccounts.id }).from(lineAccounts).where(eq(lineAccounts.isActive, 1));
  const following = eq(friends.isFollowing, 1);
  let where;
  if (lineAccountId) {
    where = and(following, or(eq(friends.lineAccountId, lineAccountId), isNull(friends.lineAccountId)));
  } else if (active.length <= 1) {
    where = following;
  } else {
    console.warn('[line] broadcast not logged: env token is not registered in line_accounts and multiple accounts exist');
    return null;
  }
  const rows = await db.select({ id: friends.id }).from(friends).where(where);
  return rows.map((r) => r.id);
}
