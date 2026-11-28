// イベントバスの第1段: 送信 Webhook。本文の data は `{friendId, eventData}`（line-harness-oss と同じ形。受け手が読む）。
// replyToken は外部へ渡さない（src/server/webhooks の fireOutgoingWebhooks が外す）。
import { fireOutgoingWebhooks } from '../../webhooks';
import type { EventHandler } from '../bus';

const handler: EventHandler = {
  stage: 1,
  name: 'outgoing-webhooks',
  async handle(event) {
    await fireOutgoingWebhooks(event.type, {
      ...(event.friendId ? { friendId: event.friendId } : {}),
      eventData: event.eventData,
    });
  },
};

export default handler;
