import { defineHandler } from 'void';
import { ok } from '../../src/server/http';

export const GET = defineHandler((c) => ok(c, { status: 'ok' as const }));
