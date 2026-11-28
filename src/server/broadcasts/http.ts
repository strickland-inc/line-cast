// 送信の route の応答と、queue を裏で進める waitUntil。
import type { Context } from 'hono';
import { fail, ok } from '../http';
import { createJobContext } from '../jobs/context';
import { processQueuedBroadcasts } from './queue';
import type { SendContext, SendOutcome } from './service';
import { env } from 'void/env';

/**
 * 応答を返したあとも Worker に queue を進めさせる。失敗しても次の cron が拾う。
 * 同じ行を cron と取り合っても、batch_offset の claim で一方だけが送る。
 */
export function queueKicker(c: Context): SendContext {
  return {
    workerUrl: env.WORKER_URL?.trim() || undefined,
    kickQueue: () => {
      const task = createJobContext()
        .then((ctx) => processQueuedBroadcasts(ctx))
        .catch((error) => console.error('[broadcast] background queue processing failed:', error));
      try {
        c.executionCtx.waitUntil(task);
      } catch {
        // waitUntil の無い環境。task はそのまま走り、間に合わなければ cron が拾う
      }
    },
  };
}

export function sendOutcomeResponse(c: Context, outcome: SendOutcome) {
  switch (outcome.kind) {
    case 'sent':
      return ok(c, outcome.data);
    case 'queued':
      return ok(c, outcome.data, 202, { queued: true, message: outcome.message });
    case 'quota-exceeded':
      return c.json({ success: false as const, error: 'quota_exceeded', quota: outcome.quota }, 403);
    case 'error':
      return fail(c, outcome.status, outcome.error);
  }
}
