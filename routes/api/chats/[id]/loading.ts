// POST /api/chats/:id/loading（LINE の「入力中」を出す。秒は 5〜60、既定 5。本文が不正でも既定で進める）
import { defineHandler } from 'void';
import { clampLoadingSeconds, sendFailure, startChatLoading } from '../../../../src/server/chats';
import { ok } from '../../../../src/server/http';

export const POST = defineHandler(async (c) => {
  let requested: unknown;
  try {
    requested = ((await c.req.json()) as { loadingSeconds?: unknown } | null)?.loadingSeconds;
  } catch {
    requested = undefined;
  }
  try {
    return ok(c, await startChatLoading(c.req.param('id')!, clampLoadingSeconds(requested)));
  } catch (error) {
    return sendFailure(c, error);
  }
});
