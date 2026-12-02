import { defineHandler } from 'void';
import { ok } from '../../../src/server/http';
import { getLiffProfile } from '../../../src/server/liff';

export const POST = defineHandler(async (c) => ok(c, await getLiffProfile(c.req.header('authorization'))));
