import { defineHandler } from 'void';
import {
  createLineAccount,
  createLineAccountBody,
  listLineAccountsWithStats,
  serializeLineAccountFull,
} from '../../../src/server/accounts';
import { requireRole } from '../../../src/server/auth';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, await listLineAccountsWithStats()));

export const POST = defineHandler(
  requireRole('owner'),
  defineHandler.withValidator({ body: createLineAccountBody })(async (c, { body }) => {
    const account = await createLineAccount(body);
    return ok(c, serializeLineAccountFull(account), 201);
  }),
);
