// ウェビナーのマイル（event_type と sourceEventId は line-harness-oss と同じ。集計が読む）。
// 冪等キーは `webinar:<eventType>:<sourceEventId>` なので、何度呼んでも1回分。
import { awardActivityMileage } from '../mileage';

export function webinarMileageMilestones(positionSeconds: number, durationSeconds: number) {
  const out: Array<{ eventType: 'webinar_watch_5m' | 'webinar_watch_15m' | 'webinar_completed'; key: '5m' | '15m' | 'complete' }> = [];
  if (positionSeconds >= 300) out.push({ eventType: 'webinar_watch_5m', key: '5m' });
  if (positionSeconds >= 900) out.push({ eventType: 'webinar_watch_15m', key: '15m' });
  if (durationSeconds > 0 && positionSeconds >= Math.floor(durationSeconds * 0.9)) out.push({ eventType: 'webinar_completed', key: 'complete' });
  return out;
}

export async function awardWebinarPositionMileage(input: {
  webinarId: string;
  friendId: string;
  sessionStartAt: number;
  positionSeconds: number;
  durationSeconds: number;
}): Promise<void> {
  await Promise.all(
    webinarMileageMilestones(input.positionSeconds, input.durationSeconds).map((m) =>
      awardActivityMileage({
        eventType: m.eventType,
        source: 'webinar',
        sourceEventId: `${input.webinarId}:${input.friendId}:${m.key}`,
        friendId: input.friendId,
        subjectKey: input.webinarId,
        metadata: {
          webinarId: input.webinarId,
          sessionStartAt: input.sessionStartAt,
          positionSeconds: input.positionSeconds,
          durationSeconds: input.durationSeconds,
          milestone: m.key,
        },
      }),
    ),
  );
}

export async function awardWebinarCtaMileage(input: { webinarId: string; friendId: string; sessionStartAt: number; ctaId?: string }): Promise<void> {
  const ctaId = input.ctaId || 'primary';
  await awardActivityMileage({
    eventType: 'webinar_cta_clicked',
    source: 'webinar',
    sourceEventId: `${input.webinarId}:${input.friendId}:${input.sessionStartAt}:${ctaId}`,
    friendId: input.friendId,
    subjectKey: `${input.webinarId}:${ctaId}`,
    metadata: { webinarId: input.webinarId, sessionStartAt: input.sessionStartAt, ctaId },
  });
}
