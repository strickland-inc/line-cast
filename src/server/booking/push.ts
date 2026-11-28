// 予約・イベント・ウェビナー・Meet の1人宛ての push。すべて sendAndLog を通し、messages_log に残す。
import { getLineAccount, LineClient, LineSenderError, sendAndLog, type Message, type SendAndLogResult } from '../line';

/** 送り先の友だち。lineAccountId が送信元のアカウント */
export interface PushTarget {
  id: string;
  lineUserId: string;
  lineAccountId: string | null;
}

export interface PushOptions {
  /** messages_log.source（`booking`、`event_booking`、`webinar`、`meet` など） */
  source: string;
  /** 再送で二重にしない鍵（UUID）。cron のリマインダは行の id を渡す */
  retryKey?: string;
  /** 省略は NULL（内部の送信）。Meet とウェビナーは `push`（line-harness-oss の /line-api プロキシ経由の記録に合わせる） */
  deliveryType?: 'push' | null;
  /** 送信元のアカウントを友だちのものと別に決めるとき（予約の line_account_id など） */
  lineAccountId?: string | null;
  /** 渡すとそのクライアントで送る（cron の JobContext のもの） */
  client?: LineClient;
}

/**
 * 友だちへ push する。送信元は options.lineAccountId、無ければ友だちの line_account_id のアカウント。
 * アカウントが無効かトークンが空なら LineSenderError を投げる（別の bot に落とさない）。
 */
export async function pushToFriend(target: PushTarget, messages: Message[], options: PushOptions): Promise<SendAndLogResult> {
  const accountId = options.lineAccountId ?? target.lineAccountId;
  let client = options.client;
  if (!client) {
    if (!accountId) throw new LineSenderError('LINE account credentials are unavailable');
    const account = await getLineAccount(accountId);
    if (!account || account.isActive !== 1 || !account.channelAccessToken?.trim()) {
      throw new LineSenderError('LINE account credentials are unavailable');
    }
    client = new LineClient(account.channelAccessToken);
  }
  return sendAndLog(
    client,
    { type: 'push', to: { friendId: target.id, lineUserId: target.lineUserId }, messages, retryKey: options.retryKey },
    { source: options.source, deliveryType: options.deliveryType ?? null, lineAccountId: accountId ?? null },
  );
}
