// GET /api/line-accounts（一覧。LINE のプロフィールと集計つき、秘密なし）
// POST /api/line-accounts（owner。登録。応答だけ秘密を平文で返す。メインプールへ自動で入れる）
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
