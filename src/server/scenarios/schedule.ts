// ステップの配信時刻の計算。
// 時刻は「JST の壁時計を UTC の欄に入れた Date」（シフト済み）で計算する。
// UTC の関数だけを使い、実行環境の TZ に左右されないようにする。
import type { scenarios, scenarioSteps } from '@schema';

export type DeliveryMode = (typeof scenarios.$inferSelect)['deliveryMode'];
export type StepSchedule = Pick<typeof scenarioSteps.$inferSelect, 'delayMinutes' | 'offsetDays' | 'offsetMinutes' | 'deliveryTime'>;

const JST_OFFSET_MS = 9 * 60 * 60_000;

/** 本当の時刻 → シフト済みの Date */
export function toShiftedJst(date: Date): Date {
  return new Date(date.getTime() + JST_OFFSET_MS);
}

/** `+09:00` 付きの文字列（本当の時刻）→ シフト済みの Date */
export function shiftedFromJstString(value: string): Date {
  return toShiftedJst(new Date(value));
}

/** シフト済みの Date → `YYYY-MM-DDTHH:mm:ss.sss+09:00`（ラベルを付け替えるだけ。もう 9 時間足さない） */
export function shiftedToJstString(date: Date): string {
  return date.toISOString().slice(0, -1) + '+09:00';
}

export interface ScheduleContext {
  /** 登録した時刻（friend_scenarios.started_at、シフト済み） */
  enrolledAt: Date;
  /** 前のステップを送った時刻（relative で使う、シフト済み）。初回は enrolledAt */
  previousDeliveredAt: Date;
  /** 今（シフト済み）。absolute_time の過去の時刻を今に寄せる */
  now: Date;
}

/**
 * 次の配信時刻（シフト済み）。
 * - relative: 前の配信 + delay_minutes
 * - elapsed: 登録 + offset_days 日 + offset_minutes 分
 * - absolute_time: 登録の offset_days 日後の delivery_time（JST の時:分）。過去なら今
 */
export function computeNextDeliveryAt(mode: DeliveryMode, step: StepSchedule, context: ScheduleContext): Date {
  switch (mode) {
    case 'elapsed':
      return new Date(context.enrolledAt.getTime() + ((step.offsetDays ?? 0) * 1440 + (step.offsetMinutes ?? 0)) * 60_000);
    case 'absolute_time': {
      const target = new Date(context.enrolledAt);
      target.setUTCDate(target.getUTCDate() + (step.offsetDays ?? 0));
      const [h, m] = (step.deliveryTime ?? '00:00').split(':').map(Number);
      target.setUTCHours(h ?? 0, m ?? 0, 0, 0);
      return target < context.now ? context.now : target;
    }
    case 'relative':
    default:
      return new Date(context.previousDeliveredAt.getTime() + (step.delayMinutes ?? 0) * 60_000);
  }
}
