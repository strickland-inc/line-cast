// GET /api/capabilities。クライアント向けの版と機能の申告（staff 認証）。定数だけを返す
import { defineHandler } from 'void';
import { ok } from '../../src/server/http';
import { capabilities } from '../../src/server/platform/capabilities';

export const GET = defineHandler((c) => ok(c, capabilities()));
