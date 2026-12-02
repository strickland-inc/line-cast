import { defineHandler } from 'void';
import { listConnections, serializeConnection } from '../../../../src/server/calendar';
import { ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, (await listConnections()).map(serializeConnection)));
