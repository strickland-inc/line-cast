// PATCH /api/tags/:id/mileage（タグのマイル報酬と倍率。省略した項目は 0 に戻る）
import { defineHandler } from 'void';
import { parseTagMileageSettings, tagMileageBody, updateTagMileage } from '../../../../src/server/crm/tag-admin';
import { ok } from '../../../../src/server/http';

export const PATCH = defineHandler.withValidator({ body: tagMileageBody })(async (c, { body }) =>
  ok(c, await updateTagMileage(c.req.param('id')!, parseTagMileageSettings(body))),
);
