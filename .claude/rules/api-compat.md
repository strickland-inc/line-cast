# API の互換

line-harness-oss 向けの MCP サーバー、外部のスクリプト、LINE の Webhook、友だちに配った URL（`/t/:linkId`、`/r/:ref`、`/auth/line`）がこの API を呼んでいる。**パス、メソッド、リクエストとレスポンスの形、状態コードを変えない。**形の正は、既存のルートとテスト（`tests/`）。line-harness-oss v0.24.1 と同じ形にしている。

| するとき | 守ること |
|---|---|
| ルートを作る | line-harness-oss v0.24.1 にあるルートなら、その形に合わせる。パスは Void のファイル名で表す（`/api/friends/:id` は `routes/api/friends/[id].ts`） |
| 応答を返す | 成功は `{ success: true, data }`、失敗は `{ success: false, error }`。一覧の paging の項目名も既存のルートに揃える。`src/server/http.ts` の `ok()`・`fail()` を使う |
| 認証 | `middleware/` の認証が `c.get('staff')` を入れる。Bearer（staff の `api_key`、env の `API_KEY`・`LEGACY_API_KEY`）と、cookie `lh_admin_session` の両方を受ける。cookie のときは GET・HEAD・OPTIONS 以外で `X-CSRF-Token` と cookie `lh_csrf` を照合する。失敗は 401 `Unauthorized`、403 `CSRF token mismatch` |
| 権限 | 役割（owner・admin・staff）の検査は `src/server/auth/` の `requireRole()` をルートに付ける。どのルートに何を要るかは `security.md` の権限の表 |
| 公開のルート | 認証を外すのは、外から呼ばれる口（Webhook、LIFF、計測リンクなど）だけ。外すなら、そのルートの中で署名、トークン、HMAC のどれかを必ず確かめる |
| 入力の検査 | `defineHandler.withValidator()` と zod。検査の失敗は `{success:false,error}` の 400 で返す。Void の既定の 400 の形をそのまま使わない |
| 処理を書く | ルートのファイルは薄く保ち、処理は `src/server/<領域>/` に書いてテストする |
| テスト | `tests/` に置き、`tests/helpers/` の D1 の代わり（db/migrations を全部当てたメモリ上の SQLite）を使う。ルートごとに、成功、認証なし、入力の誤りを最低1本 |

## サーバーの共通部品の使い方

| するとき | 使うもの |
|---|---|
| 成功を返す | `ok(c, data, status?, extra?)`。`extra` は data の外に置く項目（login の `csrfToken` など） |
| 失敗を返す | ルートでは `fail(c, status, '文')`。`src/server/` の処理からは `throw new ApiError(status, '文')` |
| 例外が漏れたとき | `middleware/02.api-errors.ts` が /api の下だけ 500 `Internal server error` に変える。ページと /webhook は変えない |
| どのルートにも当たらない /api | `routes/api/[...path].ts` が 404 `Not found` を返す。メソッドが合わない要求も同じ |
| 入力を検査する | `defineHandler.withValidator({ body, query, params })` と zod。失敗は 02 が `{ success:false, error:<最初の issue の文> }` の 400 に変える。文は zod の `error:` で決める。既存の文は変えない（`z.string({ error: 'name is required' })`） |
| 一覧の paging | `readLimitOffset()`・`readPage()` に、そのルートの既定値と上限を渡す（既存の値を変えない）。`GET /api/friends` の形は `pageEnvelope()` |
| スタッフを読む | staff 認証のルートは `currentStaff(c)`。任意認証と公開のルートは `optionalStaff(c)`。型は `c.get('staff')` |
| 役割を要る | `defineHandler(requireRole('owner', 'admin'), handler)`。失敗は 403 `この操作には<先頭の役割>権限が必要です` |
| 管理画面のページを守る | loader と action の先頭で `await requirePageStaff(c, ...roles)`。未ログインは `/admin/login` へ転送する |
| 公開のルートを足す | `src/server/auth/guard.ts` の `PUBLIC_API_RULES` に足し、ルートの中で署名かトークンを確かめる |
| LINE に送る | `sendAndLog(client, { type, to, messages, retryKey? }, { source, deliveryType?, lineAccountId, broadcastId? })` だけを使う。`client.push()` などを直接呼ばない |
| 送信元を決める | 1人宛ては `resolveSenderForFriend(friend)`、一斉配信は `resolveBroadcastSender(lineAccountId)`。止めるときは `LineSenderError` |
| 送信の失敗を分ける | 月間上限の 429 は `LineMonthlyLimitError`（再試行しない）。ほかは `LineApiError` の `status` と `responseBody` |
| 時刻を書く | `jstNow()`（`src/server/time.ts`）。形は `…+09:00` |
| テストでルートを呼ぶ | `call(method, path, { json, bearer, cookies, headers })`。cookie で変更系を呼ぶなら `...cookieSession(apiKey)` |
| テストのデータ | `createStaff()`・`createLineAccount()`・`createFriend()`。DB は `testDb()`（`void/db` の `db` と同じもの）で読む |
| テストの LINE | `lineApi.on(method, path, reply)` で応答を決め、`lineApi.calls()` で送った中身を確かめる。LINE 以外のホストへの fetch は例外になる |
| テストの env | `setEnv({ ... })`。テストごとに既定値へ戻る。値は全部作り物 |

## 業務の共通関数

ルート、webhook、cron からは次を呼ぶ。同じ処理を書き直さない。cron のジョブ関数は `createJobContext()`（`src/server/jobs/`）の文脈を受ける。

| するとき | 使うもの |
|---|---|
| follow・unfollow を受けた | `recordFollow({ lineUserId, displayName, pictureUrl, statusMessage, lineAccountId })`・`recordUnfollow(lineUserId)`（`friends/`） |
| message・postback の送り主の行を用意する | `ensureFriendForWebhookUser({ lineUserId, lineAccountId, fetchProfile })`（`friends/`） |
| 友だちを読む | `getFriendById`・`getFriendByLineUserId`・`getFriendByLineUserIdForAccount`・`listFriendsByAccount`。応答の形は `serializeFriend`（`friends/`） |
| metadata を足す | `mergeFriendMetadata(id, patch, { nullDeletes })`。API の PUT は `nullDeletes: true`、オートメーションは false（`friends/`） |
| 変数展開と条件に metadata を使う | `resolveFriendMetadata(friend)`。同じ user_id の行をまとめる（`friends/`） |
| スコアを足す | `addScore`・`applyScoring(friendId, eventType)`。読み込むとイベントバスへ `setScoreReader` を渡す（`friends/`） |
| 自動でタグを付ける | `attachTagAndFireSideEffects(friendId, tagId, { push?, lineAccountId? })`。新しく付いたときだけマイル・tag_added の登録・tag_change（`tags/`） |
| 管理画面・API でタグを付け外す | `attachTagFromStaff`（毎回 tag_change）・`detachTagFromStaff`（remove を発火）（`tags/`） |
| 副作用なしで付け外す | `addTagToFriend`（マイルだけ）・`removeTagFromFriend`（イベントなし）（`tags/`） |
| tag_change の送信元を決める | `resolveTagEventAccount(friendId, accountId?, channelId?)`（`tags/`） |
| シナリオに登録する | `enrollFriendInScenario(friendId, scenarioId)`。`current_step_order` は -1 から（`scenarios/`） |
| step 1 を今すぐ送る | `pushImmediateFirstStep(friendId, scenarioId, { workerUrl, accountChannelId }, { mode, enrollment, reply, skipCooldown })`・`enrollAndPushFirstStep`（`scenarios/`） |
| friend_add の対象を選ぶ | `listFriendAddScenarios(lineAccountId)`・`hasEnrollment`（`scenarios/`） |
| cron でステップを送る | `processStepDeliveries(ctx)`・`recoverStuckDeliveries(ctx)`。retry key は `scenarioStepRetryKey`（`scenarios/`） |
| 保存の本文から送る形にする | `buildMessage(type, content)`。carousel は flex（`messages/`） |
| 1人宛ての変数を入れる | `expandVariables(content, friend, { messageType, liffId, workerUrl })`（`messages/`） |
| 一斉配信の変数を入れる | `renderBroadcastMessageContent`・`getUnsupportedBroadcastVariables`・`hasRecipientVariables`（`messages/`） |
| テンプレートを解決する | `resolveStepContent`・`resolveTemplateContent`・`buildIntroMessage`（`messages/`） |
| 1人宛ての URL を計測リンクにする | `decorateForFriendPush`。`/t` は `verifyTrackedLinkFriend(f, fs)` が通ったときだけ友だちを特定する（`messages/`） |
| 一斉配信の揺らぎと retry key | `varyBatchMessages`・`calculateStaggerDelay`・`createBroadcastRetryKey`（`messages/`） |
| 自前の送信量の上限を見る | `getQuotaUsage()`・`wouldExceedMonthlyQuota`（`quota/`） |
| マイルの行動を残す | `enqueueEngagementEvent(input)`、止めたくない経路は `awardActivityMileage`（`mileage/`） |
| cron でマイルを反映する | `processPendingMileageEvents(ctx, { limit: 100 })`・6時間ごとに `enqueueFollowingMileageMilestones(ctx)`（`mileage/`） |
| 友だちのマイルの残高と履歴を読む | `getFriendMileage(friendId, { limit })`（`mileage/`）。財布は `user_id` で束ねる。SQL で財布を絞るときは `mileageWalletScope(friendId)` |
| cron にジョブを足す | `src/server/jobs/schedule.ts` の `TickJobs`（`*/5`、5 分ごと）か `SixHourlyJobs`（`0 */6`、6 時間ごとの集計と掃除）に足す。`crons/` のファイルは増やさない |
| LINE ログインの認可コードを替える | `exchangeLoginCode()`、認可画面は `LINE_LOGIN_AUTHORIZE_URL`（`line/`） |
