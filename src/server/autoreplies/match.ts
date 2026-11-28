// キーワード自動応答の照合と返信。
// webhook のテキストと postback から呼ぶ。返信は reply（無料）で送り、sendAndLog が messages_log に
// outgoing・`delivery_type='reply'`・`source='auto_reply'` で残す。
import { autoReplies } from '@schema';
import { and, asc, db, eq, isNull, or, sql } from 'void/db';
import { resolveFriendMetadata, type FriendRow } from '../friends';
import { getLineAccount } from '../line/accounts';
import type { LineClient } from '../line/client';
import { sendAndLog } from '../line/send';
import { buildMessage, expandVariables, renderBroadcastMessageContent, resolveTemplateContent } from '../messages';
import { keywordMatches } from './keyword';

export type AutoReplyRow = typeof autoReplies.$inferSelect;

/** マイルの残高を返す組み込みの行。照合では常に先頭に置く */
export const BUILTIN_MILEAGE_WALLET_ID = 'builtin-mileage-wallet-keyword';

export interface MatchAndReplyOptions {
  /** 受信したアカウント。そのアカウントの行と、アカウント未指定の行を照合する */
  lineAccountId: string | null;
  /** 人が打ったテキストは正規化して比べる。postback の data はそのまま */
  inputKind: 'text' | 'postback';
  workerUrl?: string;
  /** env の LIFF_URL。アカウントが分からないときの `{{liff_id}}` に使う */
  liffUrl?: string;
}

export interface MatchAndReplyResult {
  /** ルールに一致した（silent と、送信に失敗したときも true） */
  matched: boolean;
  /** reply token を使った。false ならイベントバスへ渡してよい */
  replyTokenConsumed: boolean;
}

/** 照合する有効な行。組み込みのマイルの行を先頭、残りは作成の古い順 */
export async function listMatchableAutoReplies(lineAccountId: string | null): Promise<AutoReplyRow[]> {
  const scope = lineAccountId
    ? or(isNull(autoReplies.lineAccountId), eq(autoReplies.lineAccountId, lineAccountId))
    : isNull(autoReplies.lineAccountId);
  return db
    .select()
    .from(autoReplies)
    .where(and(eq(autoReplies.isActive, 1), scope))
    .orderBy(sql`CASE WHEN ${autoReplies.id} = ${BUILTIN_MILEAGE_WALLET_ID} THEN 0 ELSE 1 END`, asc(autoReplies.createdAt));
}

function liffIdFromUrl(liffUrl: string | undefined): string | null {
  if (!liffUrl) return null;
  try {
    const url = new URL(liffUrl);
    if (url.hostname !== 'liff.line.me') return null;
    return url.pathname.split('/').filter(Boolean)[0] ?? null;
  } catch {
    return null;
  }
}

/** アカウントが分かれば、そのアカウントが有効なときの liff_id。分からなければ env の LIFF_URL から */
async function resolveLiffId(lineAccountId: string | null, liffUrl: string | undefined): Promise<string | null> {
  if (lineAccountId) {
    const account = await getLineAccount(lineAccountId);
    return account?.isActive && account.liffId ? account.liffId : null;
  }
  return liffIdFromUrl(liffUrl);
}

/**
 * 最初に一致したルールで返信する。
 * - silent: 返信せずに matched=true（テキストでは未対応に入れず、postback では「タグだけ付ける」構成に使う）
 * - template_id があればテンプレートの今の内容、無ければ行の内容。変数を入れ、`{{liff_id}}` があれば
 *   アカウントの LIFF ID を入れる（無ければ返信しない）
 * - 送信に失敗しても matched=true、replyTokenConsumed=false（呼び出し側が reply token をオートメーションへ渡せる）
 */
export async function matchAndReply(
  client: LineClient,
  friend: FriendRow,
  incomingText: string,
  replyToken: string | undefined,
  options: MatchAndReplyOptions,
): Promise<MatchAndReplyResult> {
  const rules = await listMatchableAutoReplies(options.lineAccountId);
  const rule = rules.find((r) =>
    keywordMatches({ keyword: r.keyword, matchType: r.matchType }, incomingText, {
      normalizeText: options.inputKind !== 'postback',
    }),
  );
  if (!rule) return { matched: false, replyTokenConsumed: false };
  if (rule.responseType === 'silent' || !replyToken) return { matched: true, replyTokenConsumed: false };

  try {
    const resolved = await resolveTemplateContent(rule.templateId, {
      messageType: rule.responseType,
      content: rule.responseContent,
    });
    const liffId = await resolveLiffId(options.lineAccountId, options.liffUrl);
    const metadata = await resolveFriendMetadata(friend);
    let content = expandVariables(
      resolved.messageContent,
      { id: friend.id, displayName: friend.displayName, userId: friend.userId, refCode: friend.refCode, metadata },
      { workerUrl: options.workerUrl, messageType: resolved.messageType, liffId },
    );
    if (/\{\{\s*liff_id\s*\}\}/.test(content)) {
      if (!liffId) throw new Error('LIFF ID is not configured for the matched LINE account');
      content = renderBroadcastMessageContent(resolved.messageType, content, { liffId });
    }
    await sendAndLog(
      client,
      { type: 'reply', replyToken, to: { friendId: friend.id }, messages: [buildMessage(resolved.messageType, content)] },
      { source: 'auto_reply', lineAccountId: options.lineAccountId, templateIdAtSend: resolved.templateIdAtSend },
    );
    return { matched: true, replyTokenConsumed: true };
  } catch (error) {
    console.error(`[auto-reply] reply failed (${options.inputKind})`, error);
    return { matched: true, replyTokenConsumed: false };
  }
}
