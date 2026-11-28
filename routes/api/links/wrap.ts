// POST /api/links/wrap（staff）。URL を LIFF のリダイレクトの URL で包む
import { defineHandler } from 'void';
import { z } from 'zod';
import { ok } from '../../../src/server/http';
import { wrapLink } from '../../../src/server/liff';

const body = z.object({
  url: z.string({ error: 'url is required' }).min(1, { error: 'url is required' }),
  ref: z.string().nullish(),
});

export const POST = defineHandler.withValidator({ body })((c, { body }) => ok(c, { url: wrapLink(body.url, body.ref ?? undefined) }));
