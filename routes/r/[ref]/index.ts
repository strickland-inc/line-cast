import { defineHandler } from 'void';
import { landingPage, toResponse } from '../../../src/server/liff';

export const GET = defineHandler(async (c) =>
  toResponse(await landingPage({ ref: c.req.param('ref')!, url: new URL(c.req.url), userAgent: c.req.header('user-agent') })),
);
