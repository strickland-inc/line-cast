import { defineHandler } from 'void';
import { postComment, handleLiff } from '../../../../../src/server/webinars';

export const POST = defineHandler((c) => handleLiff(c, postComment));
