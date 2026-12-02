import { defineHandler } from 'void';
import { getDeliveryHealth } from '../../../src/server/accounts';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, await getDeliveryHealth()));
