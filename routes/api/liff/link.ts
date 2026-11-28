// POST /api/liff/link（LIFF。本文の idToken を確かめる）。友だちを users に結び、ref・IG・X Harness を処理する
import { defineHandler } from 'void';
import { z } from 'zod';
import { ok } from '../../../src/server/http';
import { deferFor, linkLiffFriend } from '../../../src/server/liff';

const optional = z.string().nullish();
const body = z.object({
  idToken: z.string({ error: 'idToken is required' }).min(1, { error: 'idToken is required' }),
  displayName: optional,
  ref: optional,
  existingUuid: optional,
  crossAccountToken: optional,
  ig: optional,
  iga: optional,
  igan: optional,
});

export const POST = defineHandler.withValidator({ body })(async (c, { body }) => ok(c, await linkLiffFriend(body, deferFor(c))));
