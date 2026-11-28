// GET /api/rich-menu-groups/external?accountId=。LINE 上の全メニューと管理状態の突き合わせ
import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import { listExternalMenus } from '../../../../src/server/richmenus';

export const GET = defineHandler(async (c) => ok(c, await listExternalMenus(c.req.query('accountId'))));
