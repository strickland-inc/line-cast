// 1対1の送信系ルート（`POST /api/friends/:id/messages`、`POST /api/chats/:id/loading`）の失敗の返し方。
// 文がこちらで決めたものか LINE の応答のもの（LineSenderError・LineApiError）だけを返し、
// それ以外（SQL など）は内部の文を漏らさないよう `Internal server error` にする。
import type { Context } from 'hono';
import { fail } from '../http';
import { LineApiError, LineSenderError } from '../line/errors';

export function sendFailure(c: Context, error: unknown): Response {
  if (error instanceof LineSenderError || error instanceof LineApiError) return fail(c, 500, error.message);
  throw error;
}
