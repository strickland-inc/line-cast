// GET・PATCH・DELETE /api/rich-menu-groups/:groupId
import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import { getGroupDetail, patchGroup, readJsonBody, removeGroup } from '../../../../src/server/richmenus';

export const GET = defineHandler(async (c) => ok(c, await getGroupDetail(c.req.param('groupId')!)));

export const PATCH = defineHandler(async (c) =>
  ok(c, await patchGroup(c.req.param('groupId')!, () => readJsonBody(c.req))),
);

/** 公開中は ?force=true のときだけ消す。成功は data なし */
export const DELETE = defineHandler(async (c) => {
  await removeGroup(c.req.param('groupId')!, c.req.query('force') === 'true');
  return c.json({ success: true as const });
});
