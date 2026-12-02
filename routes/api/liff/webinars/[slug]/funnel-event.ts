import { defineHandler } from 'void';
import { funnelEvent, handleLiff } from '../../../../../src/server/webinars';

export const POST = defineHandler((c) => handleLiff(c, funnelEvent));
