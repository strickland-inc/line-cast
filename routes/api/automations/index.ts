// GET /api/automations（一覧。?lineAccountId= でそのアカウントと共通の行）
// POST /api/automations（owner・admin。作成。line_account_id は作成の INSERT で書く）
import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { createAutomation, createAutomationBody, listAutomations, serializeAutomation } from '../../../src/server/automations';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const rows = await listAutomations(c.req.query('lineAccountId') || null);
  return ok(c, rows.map(serializeAutomation));
});

export const POST = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: createAutomationBody })(async (c, { body }) => {
    const row = serializeAutomation(await createAutomation(body));
    const { id, name, eventType, actions, isActive, priority, lineAccountId, createdAt } = row;
    return ok(c, { id, name, eventType, actions, isActive, priority, lineAccountId, createdAt }, 201);
  }),
);
