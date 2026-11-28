// POST /api/users/match（owner・admin）。email、無ければ phone でユーザーを探す。読み取りだが POST
import { defineHandler } from 'void';
import { requireRole } from '../../../src/server/auth';
import { ok } from '../../../src/server/http';
import { matchBody, matchUser, serializeUser } from '../../../src/server/users';

export const POST = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: matchBody })(async (c, { body }) => ok(c, serializeUser(await matchUser(body)))),
);
