// GET /api/automations/:id/logs（?limit= 既定 100。上限 500）
import { defineHandler } from 'void';
import { AUTOMATION_LOG_LIMIT_MAX, listAutomationLogs, serializeAutomationLog } from '../../../../src/server/automations';
import { ok, readLimitOffset } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const { limit } = readLimitOffset(c, { defaultLimit: 100, maxLimit: AUTOMATION_LOG_LIMIT_MAX });
  const logs = await listAutomationLogs(c.req.param('id')!, limit);
  return ok(c, logs.map(serializeAutomationLog));
});
