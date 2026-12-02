import { lineWebhookEvents } from '@schema';
import { db, lt } from 'void/db';
import { toJstString } from '../time';

export const WEBHOOK_EVENT_TTL_DAYS = 7;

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

export async function pruneWebhookEvents(now: Date = new Date()): Promise<number> {
  const cutoff = toJstString(new Date(now.getTime() - WEBHOOK_EVENT_TTL_DAYS * 86_400_000));
  const result = await db.delete(lineWebhookEvents).where(lt(lineWebhookEvents.receivedAt, cutoff)).run();
  return result.meta?.changes ?? 0;
}
