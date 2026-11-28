// DELETE /api/meet-consultations/:externalEventId（相談とリマインダを cancelled にする。物理削除しない）
import { defineHandler } from 'void';
import { fail, ok } from '../../../src/server/http';
import { cancelMeetConsultation } from '../../../src/server/meet';

export const DELETE = defineHandler(async (c) => {
  if (!(await cancelMeetConsultation(c.req.param('externalEventId')!))) return fail(c, 404, 'consultation not found');
  return ok(c, null);
});
