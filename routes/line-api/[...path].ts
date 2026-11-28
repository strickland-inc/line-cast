// ALL /line-api/*。api.line.me への互換プロキシ。/api の外なので認証の門を通らず、処理の中で Bearer を確かめる
// （許可リスト、役割、記録、送信の門は src/server/platform/line-proxy.ts）
import { defineHandler } from 'void';
import { handleLineProxy } from '../../src/server/platform/line-proxy';

export default defineHandler((c) => handleLineProxy(c, 'api'));
