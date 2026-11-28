// GET /api/accounts/migrations。アカウント移行の一覧（新しい順）
import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import { listMigrations } from '../../../../src/server/platform/health';

export const GET = defineHandler(async (c) => ok(c, await listMigrations()));
