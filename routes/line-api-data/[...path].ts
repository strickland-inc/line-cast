// ALL /line-api-data/*。api-data.line.me への互換プロキシ（コンテンツの取得、リッチメニュー画像）。記録はしない
import { defineHandler } from 'void';
import { handleLineProxy } from '../../src/server/platform/line-proxy';

export default defineHandler((c) => handleLineProxy(c, 'data'));
