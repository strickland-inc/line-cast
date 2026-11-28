// GET /api/message-templates（名前の順。全員）、POST /api/message-templates（owner・admin。text か flex。flex は JSON を確かめる）
import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { ok } from '../../../src/server/http';
import {
  createMessageTemplate,
  listMessageTemplates,
  messageTemplateBody,
  serializeMessageTemplate,
} from '../../../src/server/templates';

export const GET = defineHandler(async (c) => ok(c, (await listMessageTemplates()).map(serializeMessageTemplate)));

export const POST = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: messageTemplateBody })(async (c, { body }) =>
    ok(c, serializeMessageTemplate(await createMessageTemplate(body)), 201),
  ),
);
