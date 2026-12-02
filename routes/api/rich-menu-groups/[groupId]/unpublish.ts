import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import { unpublishGroup } from '../../../../src/server/richmenus';

export const POST = defineHandler(async (c) => ok(c, await unpublishGroup(c.req.param('groupId')!)));
