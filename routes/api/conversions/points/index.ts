// GET・POST /api/conversions/points
import { defineHandler } from 'void';
import { createPointBody } from '../../../../src/server/affiliates';
import { createConversionPoint, listConversionPoints, serializePoint } from '../../../../src/server/conversions';
import { ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, (await listConversionPoints()).map(serializePoint)));

export const POST = defineHandler.withValidator({ body: createPointBody })(async (c, { body }) =>
  ok(c, serializePoint(await createConversionPoint(body)), 201),
);
