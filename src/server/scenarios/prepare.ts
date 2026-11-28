// ステップ1件の本文を、送る形のメッセージにする。cron と即時の step 1 が同じものを使う
// （どちらが claim を取っても、友だちには同じ飾り付けの本文が届く）。
import type { FriendRow } from '../friends/friends';
import { LineApiError } from '../line/errors';
import { resolveFriendMetadata } from '../friends/metadata';
import type { Message } from '../line/types';
import { buildMessage } from '../messages/build';
import { resolveStepContent } from '../messages/templates';
import { decorateForFriendPush } from '../messages/tracking';
import { expandVariables } from '../messages/variables';
import type { ScenarioStepRow } from './repo';

export interface PreparedStep {
  message: Message;
  templateIdAtSend: string | null;
}

export interface PrepareStepInput {
  /** 実際に送る友だちの行 */
  friend: FriendRow;
  step: Pick<ScenarioStepRow, 'templateId' | 'messageType' | 'messageContent'>;
  /** `{{form_url:}}` に使う LIFF ID。本文にあるときだけ呼ぶ */
  liffId: () => Promise<string | null>;
  /** 計測リンクの持ち主（`/t` がその LIFF へ送る）と `{{liff_id}}` のアカウント */
  linkAccountId: string | null;
  workerUrl: string | undefined;
}

/** テンプレートの解決 → 変数展開 → `{{liff_id}}` と計測リンク → メッセージ */
export async function prepareStepMessage(input: PrepareStepInput): Promise<PreparedStep> {
  const resolved = await resolveStepContent(input.step);
  const metadata = await resolveFriendMetadata(input.friend);
  let liffId: string | null = null;
  if (resolved.messageContent.includes('{{form_url:')) {
    try {
      liffId = await input.liffId();
    } catch {
      // LIFF ID が引けなくても送る（{{form_url:}} を置換しないだけ）
      liffId = null;
    }
  }
  const expanded = expandVariables(
    resolved.messageContent,
    { id: input.friend.id, displayName: input.friend.displayName, userId: input.friend.userId, refCode: input.friend.refCode, metadata },
    { workerUrl: input.workerUrl, messageType: resolved.messageType, liffId },
  );
  const decorated = await decorateForFriendPush(resolved.messageType, expanded, input.workerUrl, {
    lineAccountId: input.linkAccountId,
    friendId: input.friend.id,
  });
  return { message: buildMessage(decorated.messageType, decorated.content), templateIdAtSend: resolved.templateIdAtSend };
}

/** LINE の確定した 4xx（408・409・429 を除く）。送り直しても通らないので登録を止める */
export function isPermanentLineDeliveryError(error: unknown): boolean {
  return error instanceof LineApiError && error.status >= 400 && error.status < 500 && ![408, 409, 429].includes(error.status);
}
