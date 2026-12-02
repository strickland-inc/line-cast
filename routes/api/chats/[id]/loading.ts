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
