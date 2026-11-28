// GET /api/reminders（?lineAccountId= でそのアカウントの行だけ）、POST /api/reminders（owner・admin。作成。lineAccountId も保存する）
import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { ok } from '../../../src/server/http';
import { createReminder, listReminders, readJsonObject, serializeReminder } from '../../../src/server/reminders';

export const GET = defineHandler(async (c) => {
  const rows = await listReminders(c.req.query('lineAccountId') || undefined);
  return ok(c, rows.map(serializeReminder));
});

export const POST = defineHandler(requireRole('owner', 'admin'), async (c) => {
  const row = await createReminder(await readJsonObject(c.req));
  return ok(c, { id: row.id, name: row.name, createdAt: row.createdAt }, 201);
});
