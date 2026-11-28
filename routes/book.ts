// GET /book（公開）。Google カレンダー予約の旧画面 `/?page=book` へ 302 で送る
// c.redirect は Void の型で経路の文字列しか受けないので、Response を直に返す
import { defineHandler } from 'void';

export const GET = defineHandler(() => new Response(null, { status: 302, headers: { Location: '/?page=book' } }));
