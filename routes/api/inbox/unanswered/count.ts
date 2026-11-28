// GET /api/inbox/unanswered/count（未返信の件数、アカウント別、いちばん長い待ち時間）
import { defineHandler } from 'void';
import { countUnanswered } from '../../../../src/server/chats';
import { ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, await countUnanswered()));
