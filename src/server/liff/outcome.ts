// 公開の入口（HTML・リダイレクト・テキスト）の結果。ルートは toResponse() で返すだけにする。
import type { Context } from 'hono';
import type { Defer } from './attribution';

export type PageOutcome =
  | { type: 'redirect'; location: string }
  | { type: 'html'; html: string; status?: number }
  | { type: 'text'; text: string; status: number };

export const redirectTo = (location: string): PageOutcome => ({ type: 'redirect', location });
export const html = (body: string, status?: number): PageOutcome => ({ type: 'html', html: body, status });
export const text = (body: string, status: number): PageOutcome => ({ type: 'text', text: body, status });

/** Void の c.redirect() は自分のアプリの型付きの経路しか受けないので、Location を直に書く */
export function toResponse(outcome: PageOutcome): Response {
  if (outcome.type === 'redirect') return new Response(null, { status: 302, headers: { Location: outcome.location } });
  if (outcome.type === 'html') {
    return new Response(outcome.html, { status: outcome.status ?? 200, headers: { 'Content-Type': 'text/html; charset=UTF-8' } });
  }
  return new Response(outcome.text, { status: outcome.status, headers: { 'Content-Type': 'text/plain; charset=UTF-8' } });
}

/** waitUntil に渡す。実行コンテキストが無い（テストの外など）ときは、終わるのを待たずに失敗だけ記録する */
export function deferFor(c: Context): Defer {
  return (task) => {
    try {
      c.executionCtx.waitUntil(task);
    } catch {
      task.catch((error: unknown) => console.error('[liff] background task failed', error));
    }
  };
}

/** `CF-Connecting-IP`（ref_tracking に入れる IP） */
export function connectingIp(c: Context): string | null {
  return c.req.header('cf-connecting-ip') || null;
}
