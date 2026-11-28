// GET /api/friends/:id/mileage（残高と履歴。同じ user_id の別アカウントの分も合わせる）
import { defineHandler } from 'void';
import { getFriendMileage, readMileageLimit } from '../../../../src/server/crm';
import { ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) =>
  ok(c, await getFriendMileage(c.req.param('id')!, readMileageLimit(c.req.query('limit')))),
);
