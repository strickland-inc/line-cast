# データベース

利用者の本番の D1 には、友だちのデータが入っている。line-harness-oss の D1 からも、移し替えずに使えるようにしている。だから形は足すことしかしない。

| するとき | 守ること |
|---|---|
| テーブルや列を読む・書く | `db/schema.ts`（89 テーブル）を `@schema` から import し、`void/db` の `db` で書く |
| 形を変える | `db/schema.ts` を直し、`npx void db generate` で migration を作る。既存の列の改名、型の変更、削除はしない（本番のデータと MCP が壊れる）。足すだけにする。生成した SQL が `CREATE TABLE`・`CREATE INDEX`・`ALTER TABLE ... ADD` だけかを読んで確かめ、ファイル名の後半を中身の名前にする（`_journal.json` の tag も合わせる）。テストの DB（`tests/helpers/d1.ts`）は migration を名前の順に全部当てる |
| `db/migrations/0000_baseline.sql` | SQL の文は触らない（先頭のコメントは直してよい。Void も wrangler も適用済みをファイル名で覚えるので、記録は変わらない）。line-harness-oss の初期スキーマと同じ形。line-harness-oss から移る D1 では実行せず、適用済みとして記録する。自分の Cloudflare の D1 では、記録は wrangler の `d1_migrations` 表にある（`_void_migrations` はローカルと Void の platform 用） |
| 時刻を書く | 列ごとに既存の書き方に合わせる。多くの列は JST の `strftime('%Y-%m-%dT%H:%M:%f','now','+9 hours')` の形。コードからは `jstNow()`（`src/server/time.ts`）。形が分からない列は `0000_baseline.sql` の既定値と、その列を書いている既存のコードを見る |
| ID を作る | `crypto.randomUUID()` の文字列 |
| CHECK 制約 | SQL（baseline）の側にある。`db/schema.ts` では text の `enum` として型だけを持つ。enum に無い値を書かない |
| JSON の列 | `metadata` などは文字列で入る。読み書きで `JSON.parse`・`JSON.stringify` を通す |

## 確かめたこと

- `db/schema.ts` から作った DB と、line-harness-oss v0.24.1 の初期スキーマから作った DB を PRAGMA で比べ、89 テーブルの列・外部キー・索引が一致した（差は `DEFAULT NULL` の書き方と、TEXT の主キーの NOT NULL だけ）
- `npx void db migrate` で baseline を当てたローカルの D1 は、line-harness-oss の初期スキーマと差が 0
- line-cast で足した表: `line_webhook_events`（webhook の重複除け）、`incoming_webhook_replays`（受信 Webhook の古い形の署名の再送除け）。`20261126124042_webhook_dedup.sql` は2つの `CREATE TABLE` と2つの `CREATE INDEX` だけ
