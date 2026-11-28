// POST /webhook（LINE Messaging API の webhook）。/api の外なので認証の門は通らず、ここで署名を確かめる。
// 受付は src/server/inbound/receive.ts、イベントの処理は src/server/inbound/events.ts。
import { defineHandler } from 'void';
import { env } from 'void/env';
import { receiveWebhook, type ImageBucket } from '../src/server/inbound';

export const POST = defineHandler(async (c) => {
  const receipt = await receiveWebhook({
    contentLength: c.req.header('Content-Length'),
    readBody: () => c.req.text(),
    signature: c.req.header('X-Line-Signature'),
    context: {
      workerUrl: env.WORKER_URL?.trim() || new URL(c.req.url).origin,
      liffUrl: env.LIFF_URL,
      images: c.env.IMAGES as unknown as ImageBucket | undefined,
    },
  });
  if (receipt.task) {
    const task = receipt.task;
    try {
      c.executionCtx.waitUntil(task);
    } catch {
      // 実行コンテキストの外（ローカルの一部の実行）では、その場で待つ
      await task;
    }
  }
  return c.json(receipt.body, receipt.status);
});
