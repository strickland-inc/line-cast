import { defineHandler } from 'void';
import { oauthCallback } from '../../../../../src/server/booking/salon-calendar';

export const GET = defineHandler(oauthCallback);
