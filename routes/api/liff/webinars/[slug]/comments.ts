// POST /api/liff/webinars/:slug/comments（LIFF）。視聴者のコメント
import { defineHandler } from 'void';
import { postComment, handleLiff } from '../../../../../src/server/webinars';

export const POST = defineHandler((c) => handleLiff(c, postComment));
