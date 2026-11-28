# LINE への送信

| するとき | 守ること |
|---|---|
| どこからでも LINE に送る | `src/server/line/` の送信関数だけを通す。送るたびに `messages_log` に残す。reply も含め、自分で宛先を決めて送るものは全部残す |
| `messages_log` に何を残すか | 宛先の分かる送信（push、multicast、reply、宛先を自分で選ぶ queue と dedup の一斉配信）は、1人ごとに残す。`target_type='all'` の一斉配信（LINE の broadcast API）だけは1人ごとに残さず（`sendAndLog` に `logFriendIds: []`）、`broadcasts.success_count` で数える。自前の月間上限は messages_log の件数に、`target_type='all'` で `line_request_id` のある行の `success_count` を足して数える（`platform/quota.ts`）ので、1人ごとにも残すと同じ配信を二重に数える。`broadcasts` の行を作らない `/line-api/v2/bot/message/broadcast` のプロキシは、追従者ごとに残す（`followersForBroadcastLog`） |
| `/line-api/*` のプロキシを通る送信 | 外のエージェントが組んだ要求をそのまま転送するので、reply と narrowcast は宛先が分からず記録できない。push と multicast だけを記録する |
| 送信元のアカウントを決める | 友だちの `line_account_id` のアカウントのトークンを使う。決め方は `resolveSenderForFriend()`（`src/server/line/`） |
| 一斉送信 | 二重送信を防ぐ。状態は `broadcasts` の `status`・`batch_offset`・`batch_lock_at`・`dedup_progress` で持つ。結果が分からない送信は再送せず `last_error` に残す |
| 送信量の上限で 429 が返る | 自動で再試行しない。`line-plan-quota-insufficient` として記録する |
| 担当者の手動返信 | `/line-api/v2/bot/message/push` に `X-Line-Harness-Source: manual` が付いたものだけを手動として扱う |
| テスト | LINE の API は必ずモックする。テストから本物の LINE に送らない |

## 禁止

- `api.line.me` を `src/server/line/` の外から直接呼ぶ
- テストやローカルで、本番のチャネルアクセストークンを使う
