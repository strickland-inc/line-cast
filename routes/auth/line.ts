import { defineHandler } from 'void';
import { startFriendAdd, toResponse } from '../../src/server/liff';

export const GET = defineHandler(async (c) =>
  toResponse(await startFriendAdd({ url: new URL(c.req.url), userAgent: c.req.header('user-agent') })),
);
