// GET /setup。導入手順の静的な HTML。公開で、何も読まず何も書かない
import { defineHandler } from 'void';
import { env } from 'void/env';
import { setupPage } from '../src/server/platform/setup';

export const GET = defineHandler((c) => c.html(setupPage(env.WORKER_URL || new URL(c.req.url).origin)));
