// POST /api/liff/webinars/:slug/cta-click（LIFF）。CTA のクリック
import { defineHandler } from 'void';
import { ctaClick, handleLiff } from '../../../../../src/server/webinars';

export const POST = defineHandler((c) => handleLiff(c, ctaClick));
