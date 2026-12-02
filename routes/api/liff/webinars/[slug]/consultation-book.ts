import { defineHandler } from 'void';
import { consultationBook, handleLiff } from '../../../../../src/server/webinars';

export const POST = defineHandler((c) => handleLiff(c, consultationBook, { okEnvelope: true }));
