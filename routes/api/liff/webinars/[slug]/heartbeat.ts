import { defineHandler } from 'void';
import { heartbeat, handleLiff } from '../../../../../src/server/webinars';

export const POST = defineHandler((c) => handleLiff(c, heartbeat));
