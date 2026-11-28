// GET /api/integrations/google-calendar（旧来の接続の一覧。アカウントで絞らない）
import { defineHandler } from 'void';
import { listConnections, serializeConnection } from '../../../../src/server/calendar';
import { ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, (await listConnections()).map(serializeConnection)));
