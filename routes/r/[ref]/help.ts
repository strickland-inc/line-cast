import { defineHandler } from 'void';
import { landingHelpPage, toResponse } from '../../../src/server/liff';

export const GET = defineHandler((c) =>
  toResponse(landingHelpPage({ ref: c.req.param('ref')!, url: new URL(c.req.url), userAgent: c.req.header('user-agent') })),
);
