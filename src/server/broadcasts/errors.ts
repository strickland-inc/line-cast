import { LineApiError, LineSenderError } from '../line/errors';
import { resolveBroadcastSender, type ResolvedSender } from '../line/accounts';
import { LineClient } from '../line/client';
import { env } from 'void/env';
import { recordSenderFailure, type BroadcastRow } from './repo';

export const BROADCAST_RECORDING_ERROR = 'LINEでは受付済みですが、送信記録の保存に失敗しました。再送せず配信状況を確認してください。';
export const BROADCAST_MONTHLY_LIMIT_ERROR = 'LINEの月間配信上限に達したため、残りの配信を停止しました。';
export const QUEUE_CONTINUE_ERROR = '配信処理を継続できませんでした。配信状況を確認してください。';

export class BroadcastDeliveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BroadcastDeliveryError';
  }
}

export class BroadcastSenderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BroadcastSenderError';
  }
}

export function isDefiniteLineRejection(error: unknown): boolean {
  return error instanceof LineApiError && error.status >= 400 && error.status < 500;
}

export function broadcastDeliveryFailure(error: unknown): string {
  if (isDefiniteLineRejection(error)) {
    return `LINEが配信リクエストを拒否しました（HTTP ${(error as LineApiError).status}）。配信状況と設定を確認してください。`;
  }
  return 'LINEの受付結果を確認できませんでした。重複配信を避けるため、再送前に配信状況を確認してください。';
}

export async function resolveSenderForBroadcast(
  broadcast: Pick<BroadcastRow, 'id' | 'lineAccountId' | 'targetType'>,
): Promise<ResolvedSender> {
  if (broadcast.targetType === 'multi-account-dedup') {
    return { client: new LineClient(env.LINE_CHANNEL_ACCESS_TOKEN), lineAccountId: null, account: null };
  }
  try {
    return await resolveBroadcastSender(broadcast.lineAccountId);
  } catch (error) {
    const message = error instanceof LineSenderError ? error.message : '送信元情報を確認できないため、配信を停止しました。時間をおいて確認してください。';
    await recordSenderFailure(broadcast.id, message);
    throw new BroadcastSenderError(message);
  }
}
