// webhook のイベントの重複除け。
// LINE は同じイベントを再送するとき、同じ `webhookEventId` を付ける。処理の前に ID を line_webhook_events に claim し、
// claim できなかった（既に受けた）イベントは処理しない。7 日を過ぎた行は 6 時間ごとの cron が消す。
import { lineWebhookEvents } from '@schema';
import { db, lt } from 'void/db';
import { toJstString } from '../time';

/** 覚えておく日数。LINE の再送はこの間に収まる前提（未確認。LINE の文書は再送の期限を明示していない） */
export const WEBHOOK_EVENT_TTL_DAYS = 7;

/** 初めて見たイベントなら true（そのまま処理する）。既に受けていれば false */
export async function claimWebhookEvent(
  webhookEventId: string,
  options: { lineAccountId?: string | null; now?: Date } = {},
): Promise<boolean> {
  const result = await db
    .insert(lineWebhookEvents)
    .values({
      eventId: webhookEventId,
      lineAccountId: options.lineAccountId ?? null,
      receivedAt: toJstString(options.now ?? new Date()),
    })
    .onConflictDoNothing()
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

/** 7 日より前に受けた ID を消す（6 時間ごとの cron）。消した行の数を返す */
export async function pruneWebhookEvents(now: Date = new Date()): Promise<number> {
  const cutoff = toJstString(new Date(now.getTime() - WEBHOOK_EVENT_TTL_DAYS * 86_400_000));
  const result = await db.delete(lineWebhookEvents).where(lt(lineWebhookEvents.receivedAt, cutoff)).run();
  return result.meta?.changes ?? 0;
}
