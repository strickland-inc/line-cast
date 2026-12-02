import { defineHandler } from 'void';
import { dedupPreview, readJson } from '../../../src/server/broadcasts';
import { ok } from '../../../src/server/http';

export const POST = defineHandler(async (c) => ok(c, await dedupPreview(await readJson(c.req))));
