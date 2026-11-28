// GET /api/usage。自前の上限（env QUOTA_*）に対する友だち数と今月の送信数。max=0 は上限なし
import { defineHandler } from 'void';
import { ok } from '../../src/server/http';
import { getQuotaUsage } from '../../src/server/platform/quota';

export const GET = defineHandler(async (c) => ok(c, await getQuotaUsage()));
