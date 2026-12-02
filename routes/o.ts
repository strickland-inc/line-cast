import { defineHandler } from 'void';
import { openLiffPage, toResponse } from '../src/server/liff';

export const GET = defineHandler(async (c) =>
  toResponse(await openLiffPage({ url: new URL(c.req.url), userAgent: c.req.header('user-agent') })),
);
