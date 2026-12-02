import { getLineAccount, LineClient, LineSenderError, sendAndLog, type Message, type SendAndLogResult } from '../line';

export interface PushTarget {
  id: string;
  lineUserId: string;
  lineAccountId: string | null;
}

export interface PushOptions {
  source: string;
  retryKey?: string;
  deliveryType?: 'push' | null;
  lineAccountId?: string | null;
  client?: LineClient;
}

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
