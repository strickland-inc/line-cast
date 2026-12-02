import { reminderSteps } from '@schema';
import { asc, db, inArray } from 'void/db';
import { serializeReminderStep } from './crud';

export async function listStepsByReminder(reminderIds: string[]) {
  const byReminder = new Map<string, ReturnType<typeof serializeReminderStep>[]>();
  if (reminderIds.length === 0) return byReminder;
  const rows = await db
    .select()
    .from(reminderSteps)
    .where(inArray(reminderSteps.reminderId, reminderIds))
    .orderBy(asc(reminderSteps.offsetMinutes), asc(reminderSteps.createdAt));
  for (const row of rows) {
    const list = byReminder.get(row.reminderId) ?? [];
    list.push(serializeReminderStep(row));
    byReminder.set(row.reminderId, list);
  }
  return byReminder;
}
