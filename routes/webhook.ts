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
      await task;
    }
  }
  return c.json(receipt.body, receipt.status);
});
