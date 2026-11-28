// PUT /api/friends/:id/metadata（浅いマージ。値が null の項目は消す）
import { defineHandler } from 'void';
import { z } from 'zod';
import { updateFriendMetadata } from '../../../../src/server/crm';
import { ok } from '../../../../src/server/http';

const body = z.record(z.string(), z.unknown(), { error: 'body must be a JSON object' });

export const PUT = defineHandler.withValidator({ body })(async (c, { body }) =>
  ok(c, await updateFriendMetadata(c.req.param('id')!, body)),
);
