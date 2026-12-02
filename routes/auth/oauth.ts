import { defineHandler } from 'void';
import { startOAuth, toResponse } from '../../src/server/liff';

export const GET = defineHandler(async (c) => toResponse(await startOAuth({ url: new URL(c.req.url) })));
