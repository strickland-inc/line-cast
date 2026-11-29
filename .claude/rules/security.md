# 公開のルートと権限

認証を外すルートと、役割の検査の決まり。line-harness-oss v0.24.1 で見つけた穴を、line-cast では直している（一覧は README の「line-harness-oss との関係」）。直した形を崩さない。

## 公開のルート

| ルート | 守ること |
| --- | --- |
| `POST /webhook` | 署名が不正なら 401。アカウントは本文の `destination` で決め、そのアカウントのシークレットで検証する。`webhookEventId` を `line_webhook_events` に 7 日覚えて重複を除く |
| `GET /t/:linkId` | `?f=`・`?lu=` を信じて書き込まない。友だちの特定は、署名付きの `f`＋`fs`（HMAC、`verifyTrackedLinkFriend`）と、LINE の verify API が通した ID トークン `lt` だけ。`fs` は鍵が `API_KEY`、文字列が `line-cast:tracked-link-friend:v1\n<URL のリンクの code>\n<friendId>`、先頭 16 バイトの base64url。配った URL が通り続けるように、形を変えない。リンクの code を含むので、別のリンクには使い回せない。LINE の中のブラウザで本人が分からなければ（`fs` が無いか合わない `f` も含む）LIFF を一度通す。LIFF は、この Worker の `/t/` へ戻すときだけ `lt` を付ける。署名も `lt` も無い URL を LINE の外で開いたときは、クリックの記録と転送だけ |
| `POST /api/integrations/stripe/webhook` | `STRIPE_WEBHOOK_SECRET` が無ければ 401。署名の時刻が 5 分を過ぎたら拒む |
| `/api/webhooks/incoming/:id/receive` | `X-Webhook-Timestamp` があれば `<timestamp>.<本文>` の署名を確かめ、前後 5 分を過ぎたら拒む。時刻の無い古い形（HMAC(secret, 本文)）は、署名を `incoming_webhook_replays` に 24 時間覚え、同じ署名は処理せず 200（`duplicate: true`）で返す |
| `POST /api/meet-callback` | 認証必須。外から呼ぶときは `MEET_CALLBACK_SECRET` をヘッダで照合する（時間一定の比較） |
| `/auth/callback` の OAuth state | 署名と有効期限を確かめる。中の `uid` は存在を確かめてから結ぶ |
| 画像のキー、リッチメニューの ID | `/`・`..` を通さない |
| `/line-api/*`、`/line-api-data/*` | 許可リストのメソッドとパスだけ通す。アカウントの設定を変えるものは owner だけ |

- 公開のルートを足すときは、`src/server/auth/guard.ts` の `PUBLIC_API_RULES` に足し、ルートの中で署名かトークンを必ず確かめる。
- 外部のサービスに、利用者や友だちのデータを渡す口を作らない（QR も Worker の中で作る）。
- 秘密の比較は時間一定の比較にする。

## 権限

画面で隠すだけにせず、Worker で必ず検査する。ルートは `requireRole()`、管理画面のページは `requirePageStaff()`。

| 操作 | 要る役割 |
| --- | --- |
| 担当者の追加・削除、LINE アカウントの追加・削除とトークン、`/line-api` のアカウント設定 | owner |
| 一斉配信の送信と予約、緊急停止、シナリオとオートメーションと自動返信の作成・変更・削除、Webhook と秘密鍵、広告プラットフォーム、アフィリエイトの CV 承認、マイルの金額とルール、プール、リンクのドメイン設定、タグの削除、友だちの一括操作、ウェビナーの CTA とコメント、テンプレートの書き込み、リマインダの書き込み | owner、admin |
| 友だちの閲覧と個別の編集、タグの付け外し、個別チャットの返信、テンプレートの閲覧、予約とイベントの対応 | 全員 |

- 予約・イベントの管理 API は、query の `account_id` がそのスタッフの扱えるアカウントかを確かめる。
- 広告プラットフォームの応答では、アクセストークンを伏せる。
- Google の refresh token は `TOKEN_ENCRYPTION_KEY` で暗号化して保存する。

## 二重送信

| 何 | 守ること |
| --- | --- |
| リマインダ、予約のリマインダ、ウェビナーのフォロー | 送る前に条件付き UPDATE で行を確保（claim）する。定期実行が重なっても 1 回だけ送る |
| シナリオのステップ | `X-Line-Retry-Key` を付ける |
| 一斉配信の結果不明 | `sent` と `last_error` にして再送しない。draft に戻さない |
| `friend_scenarios.current_step_order` | 初期値は `-1`。`0` にすると、`step_order=0` だけのシナリオが何も送らずに終わる |
| 定期実行 | `crons/tick.ts`（`*/5`）と `crons/six-hourly.ts`（`0 */6`）は別のジョブを走らせる。順序は `src/server/jobs/schedule.ts` |
