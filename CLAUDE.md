# line-cast

LINE 公式アカウントの CRM。Void（Vite と Hono の上のフレームワーク）で Cloudflare Workers に配備する。API とデータベースの形は line-harness-oss v0.24.1 と同じ。利用者が自分の Cloudflare で動かす。

@AGENTS.md

## 使うもの

- Node.js 24 以上
- 開発 `npm run dev`、テスト `npm test`、型 `npm run typecheck`、組み立て `npm run build`
- 作り物のデータ `npm run db:seed`。DB の形を変える `npx void db generate`
- Void の使い方は `node_modules/void/docs/` を読む
- `.env` には作り物の値だけを入れる。必須の名前は `env.ts`
- `npm run dev` は、シェルの `LINE_CHANNEL_*` と `API_KEY` を外して起動する。Void はシェルの値を `.env` より優先するため
- 画面の部品の見本は `/admin/components`。LIFF の画面は `/?liffMock=1&page=<画面>` で、LINE のアプリが無くても開ける（偽の LIFF は `src/ui/liff/mock/`）。どちらも開発用のサーバーだけにあり、本番の組み立てには入らない

## 置き場

| 何 | どこ |
| --- | --- |
| HTTP の入口（API、Webhook、LINE プロキシ、`/t`・`/r`・`/auth` など） | `routes/`（ファイルがそのままパスになる） |
| 業務の処理 | `src/server/<領域>/`。routes と crons からはここを呼ぶ |
| LINE の API を呼ぶ処理 | `src/server/line/` |
| 定期実行 | `crons/`。ジョブは `src/server/jobs/schedule.ts` に足す |
| 管理画面 | `pages/admin/`（URL は `/admin/...`） |
| LIFF と公開ページ | `pages/` の直下 |
| 画面の部品と CSS | `src/ui/`、`src/styles/` |
| テスト | `tests/` |
| DB の定義 | `db/schema.ts` と `db/migrations/` |

## 決まり

- API の互換: `.claude/rules/api-compat.md`
- データベース: `.claude/rules/database.md`
- 画面: `.claude/rules/ui.md`
- LINE への送信: `.claude/rules/line-sending.md`
- 公開のルートと権限: `.claude/rules/security.md`
- 変更は `CHANGELOG.md` に書く。利用者に更新の作業が要るなら「更新のときにすること」に書く
- 版の番号はセマンティック バージョニング。0.x の間は、小さな版（0.1 → 0.2）で互換が崩れることがある

## 進め方

1. 直したいことや作りたいものは、先に Issue で相談する。小さな修正は省いてよい
2. `main` からブランチを切る
3. 新しい機能と直した不具合には、テストを足す。`npm test`、`npm run typecheck`、`npm run build` を全部通す（CI は無い）
4. Pull Request に、何を変えたか、なぜ変えたか、どう確かめたかを書く

- 脆弱性は `SECURITY.md` の窓口から報告する
