// POST /api/conversions/track（CV を記録する。帰属は友だちの ref_tracking の last-touch）
import { defineHandler } from 'void';
import { trackBody } from '../../../src/server/affiliates';
import { serializeEvent, trackConversion } from '../../../src/server/conversions';
import { ok } from '../../../src/server/http';

export const POST = defineHandler.withValidator({ body: trackBody })(async (c, { body }) =>
  ok(c, serializeEvent(await trackConversion(body)), 201),
);
