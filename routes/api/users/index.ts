// GET /api/users（一覧）、POST /api/users（作成）。どちらも owner・admin
import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { ok } from '../../../src/server/http';
import { createUser, listUsers, serializeUser, userBody } from '../../../src/server/users';

export const GET = defineHandler(requireRole('owner', 'admin'), async (c) => ok(c, (await listUsers()).map(serializeUser)));

export const POST = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: userBody })(async (c, { body }) => ok(c, serializeUser(await createUser(body)), 201)),
);
