import type { scenarios, scenarioSteps } from '@schema';

export type DeliveryMode = (typeof scenarios.$inferSelect)['deliveryMode'];
export type StepSchedule = Pick<typeof scenarioSteps.$inferSelect, 'delayMinutes' | 'offsetDays' | 'offsetMinutes' | 'deliveryTime'>;

const JST_OFFSET_MS = 9 * 60 * 60_000;

export function toShiftedJst(date: Date): Date {
  return new Date(date.getTime() + JST_OFFSET_MS);
}

export function shiftedFromJstString(value: string): Date {
  return toShiftedJst(new Date(value));
}

export function shiftedToJstString(date: Date): string {
  return date.toISOString().slice(0, -1) + '+09:00';
}

export interface ScheduleContext {
  enrolledAt: Date;
  previousDeliveredAt: Date;
  now: Date;
}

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
