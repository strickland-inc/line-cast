# 開発に参加する

- line-cast へのご協力ありがとうございます。
- 不具合の報告、機能の提案、コードの変更を歓迎します。
- 脆弱性は Issue に書かず、[SECURITY.md](SECURITY.md) の窓口から報告してください。

## 用意するもの

- Node.js 24 以上
- Git

## 手元での動かし方

1. 必要なものを入れる。

   ```bash
   npm ci
   ```

2. `.env` を作り、作り物の値を入れる。中身は [README](README.md) の「自分のパソコンで試す」にあります。本物のトークンやシークレットを入れないでください。
3. 作り物のデータを入れる。

   ```bash
   npm run db:seed
   ```

4. 開発用のサーバーを起動する。

   ```bash
   npm run dev
   ```

- シェルに `LINE_CHANNEL_ACCESS_TOKEN` などを export していても、`npm run dev` はそれらを外して起動します。Void はシェルの値を `.env` より優先するためです。
- `/admin/components` で、画面の部品の見本を見られます。開発用のサーバーだけにあり、本番の組み立てには入りません。
- LIFF の画面は、`/?liffMock=1&page=<画面>` で、LINE のアプリが無くても開けます。偽の LIFF の中身は `src/ui/liff/mock/` にあり、これも本番には入りません。

## 進め方

1. Issue で、直したいことや作りたいものを先に相談する。小さな修正は、Issue を省いてもかまいません。
2. `main` からブランチを切る。
3. 変更して、下の検査を全部通す。
4. Pull Request を出す。何を変えたか、なぜ変えたか、どう確かめたかを書いてください。

## 検査

| コマンド | 内容 |
| --- | --- |
| `npm test` | テストを実行する |
| `npm run typecheck` | 型を検査する |
| `npm run build` | Cloudflare Workers 用に組み立てる |

- CI はありません。Pull Request を出す前に、手元で 3 つとも通してください。
- テストは本物の LINE にも Cloudflare にもつなぎません。LINE の API はモック、D1 はメモリ上の SQLite です（`tests/helpers/`）。
- 新しい機能と直した不具合には、テストを足してください。

## 決まり

細かい決まりは [.claude/rules/](.claude/rules/) にあります。Claude Code と Codex も、同じ決まりを読みます。

| 何 | 決まり |
| --- | --- |
| API | パス、形、状態コードを変えない。line-harness-oss 向けの MCP サーバーと外部のスクリプトが呼んでいるため（[api-compat.md](.claude/rules/api-compat.md)） |
| データベース | 列とテーブルは足すだけ。改名、型の変更、削除はしない。利用者の本番のデータが壊れるため（[database.md](.claude/rules/database.md)） |
| LINE への送信 | `src/server/line/` の送信関数だけを通し、記録を残す（[line-sending.md](.claude/rules/line-sending.md)） |
| 画面 | デジタル庁デザインシステムの値（`src/styles/tokens.css`）を使い、キーボードで操作できるようにする（[ui.md](.claude/rules/ui.md)） |
| 公開のルートと権限 | 認証を外すルートは、署名かトークンを必ず確かめる。変更の操作はサーバーで役割を検査する（[security.md](.claude/rules/security.md)） |
| コメント | 「なぜ」だけを書く。コードを言い換えたコメントは書かない |

## 版の番号

- [セマンティック バージョニング](https://semver.org/lang/ja/) に従います。0.x の間は、小さな版（0.1 → 0.2）で互換が崩れることがあります。
- 変更は [CHANGELOG.md](CHANGELOG.md) に書きます。秘密の値を足す、利用者に操作を求めるなど、更新のときに要ることは「更新のときにすること」に書いてください。
