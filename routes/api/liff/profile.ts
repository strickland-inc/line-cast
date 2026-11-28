// POST /api/liff/profile（LIFF。Bearer の LINE ID トークンを確かめる）。呼んだ本人の友だちの概要
import { defineHandler } from 'void';
import { ok } from '../../../src/server/http';
import { getLiffProfile } from '../../../src/server/liff';

export const POST = defineHandler(async (c) => ok(c, await getLiffProfile(c.req.header('authorization'))));
