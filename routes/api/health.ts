// GET /api/health。稼働確認（認証の門の公開リストにある）。何も読まない
import { defineHandler } from 'void';
import { ok } from '../../src/server/http';

export const GET = defineHandler((c) => ok(c, { status: 'ok' as const }));
