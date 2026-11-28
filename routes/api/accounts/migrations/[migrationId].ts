// GET /api/accounts/migrations/:migrationId。移行 1 件
import { defineHandler } from 'void';
import { fail, ok } from '../../../../src/server/http';
import { getMigration } from '../../../../src/server/platform/health';

export const GET = defineHandler(async (c) => {
  const migration = await getMigration(c.req.param('migrationId')!);
  if (!migration) return fail(c, 404, 'Migration not found');
  return ok(c, migration);
});
