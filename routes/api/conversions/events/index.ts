// GET /api/conversions/events（絞り込み。limit 既定 100。上限 1000）
import { defineHandler } from 'void';
import { listConversionEvents, serializeEvent } from '../../../../src/server/conversions';
import { ok, readLimitOffset } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => {
  const { limit, offset } = readLimitOffset(c, { defaultLimit: 100, maxLimit: 1000 });
  const q = (k: string) => c.req.query(k) || undefined;
  const rows = await listConversionEvents({
    conversionPointId: q('conversionPointId'),
    friendId: q('friendId'),
    affiliateCode: q('affiliateCode'),
    startDate: q('startDate'),
    endDate: q('endDate'),
    limit,
    offset,
  });
  return ok(c, rows.map(serializeEvent));
});
