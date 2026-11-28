// GET /api/meet-consultations?status=（既定 confirmed、cancelled・completed・all）
// POST /api/meet-consultations（externalEventId で upsert。入力の誤りは文をそのまま 400、友だちが居なければ 404）
import { defineHandler } from 'void';
import { fail, ok } from '../../../src/server/http';
import {
  listMeetConsultations,
  MEET_CONSULTATION_STATUSES,
  MeetConsultationInputError,
  registerMeetConsultation,
  type MeetConsultationStatusFilter,
} from '../../../src/server/meet';

export const GET = defineHandler(async (c) => {
  const status = c.req.query('status') ?? 'confirmed';
  if (!(MEET_CONSULTATION_STATUSES as readonly string[]).includes(status)) return fail(c, 400, 'invalid status');
  return ok(c, await listMeetConsultations(status as MeetConsultationStatusFilter));
});

export const POST = defineHandler(async (c) => {
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  try {
    return ok(c, await registerMeetConsultation(body && typeof body === 'object' ? body : {}), 201);
  } catch (error) {
    if (error instanceof MeetConsultationInputError) return fail(c, error.status, error.message);
    throw error;
  }
});
