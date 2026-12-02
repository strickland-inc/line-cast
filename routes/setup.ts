import { defineHandler } from 'void';
import { env } from 'void/env';
import { setupPage } from '../src/server/platform/setup';

export const GET = defineHandler((c) => c.html(setupPage(env.WORKER_URL || new URL(c.req.url).origin)));
