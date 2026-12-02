import { defineHandler } from 'void';
import { ok } from '../../src/server/http';
import { capabilities } from '../../src/server/platform/capabilities';

export const GET = defineHandler((c) => ok(c, capabilities()));
