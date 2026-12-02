import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import { listExternalMenus } from '../../../../src/server/richmenus';

export const GET = defineHandler(async (c) => ok(c, await listExternalMenus(c.req.query('accountId'))));
