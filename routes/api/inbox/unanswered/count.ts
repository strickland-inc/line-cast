import { defineHandler } from 'void';
import { countUnanswered } from '../../../../src/server/chats';
import { ok } from '../../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, await countUnanswered()));
