// 2. /api の失敗の形を揃える（応答の形は line-harness-oss と同じ。既存クライアントが読む）。
// - ルートや処理が投げた例外を `{ success: false, error }` にする（ApiError なら、その状態コードと文）
// - Void の withValidator の 400 を `{ success: false, error }` にする
// 対象は /api の下だけ。ページは Void の `_error` が、/webhook などはルート自身が返す。
import { defineMiddleware } from 'void';
import { errorToResponse, isApiPath, rewriteValidationFailure } from '../src/server/http';

export default defineMiddleware(async (c, next) => {
  await next();
  if (!isApiPath(new URL(c.req.url).pathname)) return;
  if (c.error) {
    if (!(c.error instanceof Error && 'status' in c.error)) console.error(`[api] ${c.req.method} ${c.req.path}`, c.error);
    c.res = errorToResponse(c.error);
    return;
  }
  const rewritten = await rewriteValidationFailure(c.res);
  if (rewritten) c.res = rewritten;
});
