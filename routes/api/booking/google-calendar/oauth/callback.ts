// GET /api/booking/google-calendar/oauth/callback（公開。署名と期限つきの state を確かめる）
import { defineHandler } from 'void';
import { oauthCallback } from '../../../../../src/server/booking/salon-calendar';

export const GET = defineHandler(oauthCallback);
