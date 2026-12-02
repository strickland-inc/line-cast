import { defineHandler } from 'void';
import { ok } from '../../src/server/http';
import { getQuotaUsage } from '../../src/server/platform/quota';

export const GET = defineHandler(async (c) => ok(c, await getQuotaUsage()));
