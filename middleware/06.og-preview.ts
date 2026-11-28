// 6. リンクプレビューのボット（LINE・X・Facebook など）が LIFF の画面のパス（`/`、`/events/:id`、`?page=form&id=`）を
// 読みに来たら、画面の代わりに OGP の HTML を返す。
// `/t/:linkId` と `/o` は自分の経路の中で返す。判定と中身は src/server/acquisition/og.ts。
import { defineMiddleware } from 'void';
import { buildOgForLiffPath, wantsLiffOgPreview } from '../src/server/acquisition/og';

export default defineMiddleware(async (c, next) => {
  const url = new URL(c.req.url);
  if (!wantsLiffOgPreview(c.req.method, url.pathname, c.req.header('user-agent'))) return next();
  return c.html(await buildOgForLiffPath(url));
});
