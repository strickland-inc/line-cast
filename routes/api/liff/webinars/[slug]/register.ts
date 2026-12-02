import { defineHandler } from 'void';
import { register, handleLiff } from '../../../../../src/server/webinars';

export const POST = defineHandler((c) => handleLiff(c, register));
