// POST /api/broadcasts/:id/test-send（テスト受信者へだけ送る。応答は data で包まない {success,sent,failed}）
import { defineHandler } from 'void';
import { env } from 'void/env';
import { testSendBroadcast } from '../../../../src/server/broadcasts';

export const POST = defineHandler(async (c) => {
  // 計測リンクの土台は WORKER_URL、無ければ要求の URL（呼び出し側が決める Origin ヘッダは使わない）
  const workerUrl = env.WORKER_URL || new URL(c.req.url).origin;
  const result = await testSendBroadcast(c.req.param('id')!, workerUrl);
  return c.json({ success: true as const, sent: result.sent, failed: result.failed });
});
