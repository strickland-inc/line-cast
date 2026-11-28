// POST /api/liff/webinars/:slug/funnel-event（LIFF）。CTA からフォーム送信までの段階
import { defineHandler } from 'void';
import { funnelEvent, handleLiff } from '../../../../../src/server/webinars';

export const POST = defineHandler((c) => handleLiff(c, funnelEvent));
