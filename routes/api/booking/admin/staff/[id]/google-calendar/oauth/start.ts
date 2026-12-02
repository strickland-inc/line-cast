import { defineHandler } from 'void';
import { oauthStart } from '../../../../../../../../src/server/booking/salon-calendar';

export const POST = defineHandler(oauthStart);
