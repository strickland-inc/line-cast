// GET /api/staff/me。ログイン中のスタッフ自身。役割は問わない
import { defineHandler } from 'void';
import { currentStaff } from '../../../src/server/auth/roles';
import { ok } from '../../../src/server/http';
import { getMe } from '../../../src/server/staff';

export const GET = defineHandler(async (c) => ok(c, await getMe(currentStaff(c))));
