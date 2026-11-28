// PATCH /api/booking/admin/requests/:id?account_id=（approve・reject・expire・cancel・complete・no_show）
import { defineHandler } from 'void';
import { patchRequest } from '../../../../../src/server/booking/salon-admin';

export const PATCH = defineHandler(patchRequest);
