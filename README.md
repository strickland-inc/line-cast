# line-cast

## これは何か

- LINE 公式アカウントの顧客管理（CRM）と配信のアプリです。
- 友だちの一覧、タグ、個別チャット、シナリオ配信、一斉配信、予約、フォーム、計測を、1 つの管理画面で扱います。
- 自分の Cloudflare アカウントで動かします。友だちのデータは、あなたの Cloudflare の中にだけ保存されます。
- 無料で使えて、ライセンスは MIT です。

![ホームの画面](.github/screenshots/home.png)

## できること

| まとまり | できること |
| --- | --- |
| 顧客管理 | 友だちの一覧と検索、タグ、メモ、個別チャット、未対応の一覧、重複の検出 |
| 配信 | 友だち追加のときのあいさつ、シナリオ配信（ステップ配信）、一斉配信と予約、テンプレート、リッチメニュー、リマインダ、ウェビナー |
| 自動化 | キーワードの自動返信、オートメーション（条件で タグを付ける、メッセージを送るなど）、Webhook の送受信 |
| 分析 | 友だち追加の経路（リファラルリンク）、コンバージョンの計測、アフィリエイト、マイル（ポイント）、フォームの回答 |
| 予約 | メニューと担当者ごとの予約、イベントの予約、Google カレンダーとの連携 |
| 運用 | 複数の LINE 公式アカウントの切り替え、担当者と役割（owner・admin・staff）、BAN の検知、緊急停止 |

- 管理画面は 53 画面です。
- 友だちが LINE の中で開く画面（LIFF）も入っています。フォーム、予約、マイルの確認などです。
- API は [line-harness-oss](https://github.com/Shudesu/line-harness-oss) v0.24.1 と同じ形です。line-harness-oss 向けの MCP サーバーや外部のスクリプトから、そのまま呼べます。

| 友だち管理 | 個別チャット |
| --- | --- |
| ![友だち管理](.github/screenshots/friends.png) | ![個別チャット](.github/screenshots/chats.png) |

| シナリオ配信 | 一斉配信 |
| --- | --- |
| ![シナリオ配信](.github/screenshots/scenarios.png) | ![一斉配信](.github/screenshots/broadcasts.png) |

写真のデータは、すべて作り物です。

## 使っているもの

| 名前 | 役割 |
| --- | --- |
| LINE Messaging API | メッセージの送受信 |
| LINE ログインと LIFF | LINE の中で開く画面と、友だちの本人確認 |
| Cloudflare Workers | アプリを動かす場所 |
| Cloudflare D1 | データの保存先（SQLite） |
| Cloudflare R2 | 画像の保存先 |
| Void | アプリの作り（Vite と Hono の上のフレームワーク）と、Cloudflare への配備 |
| Node.js と npm | インストールと、アプリの組み立て |
| Git | アプリのファイルの取得と更新 |

## はじめる前に用意するもの

- LINE 公式アカウント
- [LINE Developers](https://developers.line.biz/console/) のアカウント
- [Cloudflare](https://dash.cloudflare.com/sign-up) のアカウント
- Node.js 24 以上
- Git

## 費用

小さな公式アカウントなら、Cloudflare の無料プラン（Workers Free）で動きます。LINE の送信料は、LINE 公式アカウントの料金プランに従います（このアプリとは別です）。

line-cast は、定期実行（Cron Triggers）を 2 本使います。5 分ごとの配信の処理と、6 時間ごとの集計と掃除です。

| 項目 | 無料プラン（Workers Free） | 有料プラン（Workers Paid） |
| --- | --- | --- |
| 月額 | 0 ドル | 最低 5 ドル（アカウントごと） |
| リクエスト | 1 日 10 万回 | 月 1,000 万回まで込み。超えると 100 万回ごとに 0.30 ドル |
| 1 回の CPU 時間の上限 | 10 ミリ秒 | 30 秒（設定で 5 分まで） |
| 定期実行（Cron Triggers） | アカウント全体で 5 本 | アカウント全体で 1,000 本 |
| D1 の読み取り | 1 日 500 万行 | 月 250 億行まで込み |
| D1 の書き込み | 1 日 10 万行 | 月 5,000 万行まで込み |
| D1 の容量 | 1 つのデータベースで 500 MB | 1 つのデータベースで 10 GB |
| D1 の復元点（Time Travel） | 7 日 | 30 日 |
| R2 の容量 | 月 10 GB まで無料。超えると 1 GB ごとに 0.015 ドル | 同じ |

- 2026 年 11 月 28 日に、Cloudflare の公開ページ（[Workers の料金](https://developers.cloudflare.com/workers/platform/pricing/)、[Workers の上限](https://developers.cloudflare.com/workers/platform/limits/)、[D1 の料金](https://developers.cloudflare.com/d1/platform/pricing/)、[D1 の上限](https://developers.cloudflare.com/d1/platform/limits/)、[R2 の料金](https://developers.cloudflare.com/r2/pricing/)）で確かめた値です。最新の値は、それぞれのページで確かめてください。
- **定期実行の 5 本は、アカウント全体の数です。** 同じ Cloudflare アカウントで、ほかのアプリがすでに 4 本以上使っていると、line-cast を配備できません。そのときは、別の Cloudflare アカウントを作るか、有料プランにします。
- 無料プランで D1 の 1 日の上限を超えると、その日は書き込みが失敗します。料金はかかりません。友だちが数万人いる、一斉配信を毎日する、といった使い方なら、有料プランにしてください。
- 無料プランの CPU 時間の上限（1 回 10 ミリ秒）で、友だちの多いアカウントの定期実行が足りるかは、まだ測っていません。止まるようなら有料プランにしてください。
- R2 を初めて使うときは、Cloudflare の画面で R2 の利用手続きが要ります。支払い方法の登録を求められるかは、Cloudflare の画面で確かめてください。

## AI に入れてもらう

Claude Code か Codex に、次の文をそのまま渡します。

```text
https://github.com/strickland-inc/line-cast
上記リポジトリをクローンして、README.md を読み、「自分で入れる」の手順どおりにインストールしてください。
LINE Developers と Cloudflare での操作、ログインなど、自分でできない操作は、私に頼んでください。
秘密の値（チャネルシークレット、アクセストークン、API キー）は、画面や会話に表示しないでください。
```

## 自分で入れる

1 から 6 まで、順番に進めます。所要時間は、1 時間ほどです。

### 1. LINE の Messaging API チャネルを用意する

1. [LINE Developers コンソール](https://developers.line.biz/console/) を開き、公式アカウントのプロバイダーを選ぶ。
2. 公式アカウントの Messaging API チャネルを開く。無ければ、[LINE Official Account Manager](https://manager.line.biz/) の「設定」から Messaging API を有効にする。
3. 「チャネル基本設定」のチャネル ID とチャネルシークレットを控える。
4. 「Messaging API 設定」で、チャネルアクセストークン（長期）を発行して控える。

### 2. LINE ログインのチャネルと LIFF アプリを作る

1. 同じプロバイダーで、「新規チャネル作成」から「LINE ログイン」を選ぶ。アプリのタイプは「ウェブアプリ」にする。
2. 「チャネル基本設定」のチャネル ID とチャネルシークレットを控える。
3. 同じ「チャネル基本設定」の「リンクされた LINE 公式アカウント」で、手順 1 の公式アカウントを選ぶ。下の 7 の「友だち追加オプション」に要ります。
4. 「LIFF」のタブで「追加」を押す。
5. サイズは「Full」、エンドポイント URL は仮に `https://example.com` を入れる。手順 5 で、本当の URL に直します。
6. Scope は `openid` と `profile` を選ぶ。
7. 「友だち追加オプション」を「On (Normal)」にする。
8. 作ったら、LIFF ID と LIFF URL（`https://liff.line.me/` で始まるもの）を控える。

- LINE ログインのチャネルは、作った直後は「開発中」です。開発中のあいだは、チャネルの管理者として登録した人しかログインできません。友だちに使ってもらう前に「公開済み」にしてください。

### 3. アプリのファイルを取得する

1. アプリのファイルを取得する。

   ```bash
   git clone https://github.com/strickland-inc/line-cast.git
   ```

2. フォルダに入り、必要なものを入れる。

   ```bash
   cd line-cast && npm ci
   ```

### 4. Cloudflare につなぎ、1 回目の公開をする

1. Cloudflare につなぐ。ブラウザが開くので、ログインして、使うアカウントを選ぶ。

   ```bash
   npx void connect --platform cloudflare
   ```

   **そのアカウントに `line-cast` という名前の Worker がすでにあるなら、ここで止めてください。** Worker の名前は `package.json` の `name` で決まり、同じ名前の Worker のコードと秘密の値を上書きします。別の Cloudflare アカウントを使ってください。

2. 1 回目の公開をする。データベース（D1）と画像の置き場（R2）が、このとき作られます。

   ```bash
   npx void deploy
   ```

   秘密の値をまだ入れていないので、最後に `This Worker has not been deployed yet` と、入れる値の名前を表示して止まります。それで正しい状態です。手順 5 で値を入れます。

- 秘密の値は、1 回目の公開のあとでないと入れられません。先に `npx void secret put` を実行すると、`has no worker name` と表示して止まります。
- フォルダにできた `void.lock.json` を消さないでください。使う Cloudflare のアカウントと、作ったデータベースの ID が書いてあります。消すと、次の公開で空のデータベースが新しく作られます。

### 5. 秘密の値を入れて公開する

1. 管理画面のログインに使う API キーを作る。表示された値を、パスワードの管理アプリなどに控える。

   ```bash
   openssl rand -hex 32
   ```

2. 次の 5 つを、1 つずつ入れる。コマンドを実行すると値を聞かれるので、控えた値を貼り付ける。

   ```bash
   npx void secret put LINE_CHANNEL_ACCESS_TOKEN
   ```

   ```bash
   npx void secret put LINE_CHANNEL_SECRET
   ```

   ```bash
   npx void secret put LINE_LOGIN_CHANNEL_ID
   ```

   ```bash
   npx void secret put LIFF_URL
   ```

   ```bash
   npx void secret put API_KEY
   ```

| 名前 | 入れる値 |
| --- | --- |
| `LINE_CHANNEL_ACCESS_TOKEN` | 手順 1 のチャネルアクセストークン |
| `LINE_CHANNEL_SECRET` | 手順 1 のチャネルシークレット |
| `LINE_LOGIN_CHANNEL_ID` | 手順 2 の LINE ログインのチャネル ID |
| `LIFF_URL` | 手順 2 の LIFF URL |
| `API_KEY` | この手順の 1 で作った API キー |

3. もう一度公開する。

   ```bash
   npx void deploy
   ```

4. 最後に表示された URL（`https://line-cast.<あなたのサブドメイン>.workers.dev` のような形）を控える。以下、この URL を「アプリの URL」と呼びます。
5. LINE Developers の LIFF の設定に戻り、エンドポイント URL を「アプリの URL」に直す。末尾は `/` にする。
6. 同じ LINE ログインのチャネルの「LINE ログイン設定」で、コールバック URL に「アプリの URL」＋ `/auth/callback` を入れる。

- 秘密の値は、Cloudflare に暗号化して保存されます。このフォルダのファイルには書きません。
- 任意の値（Google カレンダー、Stripe など）は、[env.ts](env.ts) に一覧があります。使うときに同じ方法で入れ、もう一度公開します。

### 6. LINE とアプリをつなぐ

1. LINE Developers の Messaging API チャネルの「Messaging API 設定」で、Webhook URL に「アプリの URL」＋ `/webhook` を入れる。
2. 「検証」を押し、成功と出ることを確かめる。
3. 「Webhook の利用」をオンにする。
4. LINE Official Account Manager の「応答設定」で、あいさつメッセージと応答メッセージをオフにする。オンのままだと、その送信が line-cast の記録に残りません。
5. 「アプリの URL」＋ `/admin/login` を開き、手順 5 の API キーでログインする。
6. メニューの「LINE アカウント」で、公式アカウントを登録する。アカウント名（管理画面で見分けるための名前）と、手順 1 と 2 で控えた、Messaging API のチャネル ID・チャネルシークレット・チャネルアクセストークン、LINE ログインのチャネル ID・チャネルシークレット、LIFF ID を入れる。
7. 自分のスマートフォンで公式アカウントを友だちに追加し、「友だち管理」に出ることを確かめる。

- 「アプリの URL」＋ `/setup` に、つなぎ方の手引きがあります。Webhook の URL も、そこに正しく出ます。

## 担当者を増やす

1. owner が、メニューの「スタッフ管理」を開く。
2. 名前と役割を決めて、担当者を追加する。
3. 表示された API キーを、本人に渡す。キーは、その画面で 1 度だけ表示されます。
4. 本人は、そのキーで管理画面にログインする。

| 役割 | できること |
| --- | --- |
| owner | すべて。担当者の追加と削除、LINE アカウントの追加と削除、アクセストークンの変更 |
| admin | 一斉配信の送信と予約、シナリオ・オートメーション・自動返信の作成と変更、Webhook、タグの削除、友だちの一括操作など |
| staff | 友だちの閲覧と個別の編集、タグの付け外し、個別チャットの返信、予約の対応 |

- 役割の検査は、画面だけでなくサーバーでも行います。
- キーを渡すときは、チャットなど、相手だけが見られる場所を使ってください。

## 新しいバージョンにする

1. [CHANGELOG.md](CHANGELOG.md) を読み、「更新のときにすること」が書いてあれば先に済ませる。新しい秘密の値が要るバージョンでは、ここに書きます。
2. 新しいファイルを取得する。

   ```bash
   git pull
   ```

3. 必要なものを入れ直す。

   ```bash
   npm ci
   ```

4. 公開する。データベースの形の変更（migration）も、このとき当たります。

   ```bash
   npx void deploy
   ```

- 公開の前に、Void がデータベースの復元点を作り、戻すコマンド（`npx void db restore …`）を表示します。更新のあとで困ったら、そのコマンドで戻せます。戻すと、復元点のあとに書かれたデータは消えます。
- 新しいバージョンで要る秘密の値が入っていないと、公開は止まり、足りない名前を表示します。手順 5 と同じ方法で入れて、もう一度公開します。
- アプリのファイルを自分で書き換えていると、`git pull` が止まることがあります。書き換えるなら、GitHub でリポジトリを fork して、自分の fork で管理してください。
- データベースの形の変更は、列やテーブルを足すだけにしています。消したり名前を変えたりはしません。

## こまったとき

| 起きること | 確かめること |
| --- | --- |
| `npx void deploy` が「Cron Triggers」の上限で止まる | 同じ Cloudflare アカウントの、ほかのアプリの定期実行の数。「費用」の節を見る |
| `npx void secret put` が `has no worker name` で止まる | 手順 4 の 2 の、1 回目の公開を先にしたか |
| `npx void deploy` が `This Worker has not been deployed yet` で止まる | 表示された名前の秘密の値を、手順 5 の 2 で入れたか |
| Webhook の「検証」が失敗する | `LINE_CHANNEL_SECRET` が Messaging API チャネルのものか。URL の末尾が `/webhook` か |
| 友だちを追加しても「友だち管理」に出ない | 「Webhook の利用」がオンか。管理画面の「LINE アカウント」に登録したか |
| 管理画面にログインできない | `API_KEY` に入れた値か。前後に空白が入っていないか |
| LIFF の画面が開かない | LIFF のエンドポイント URL が「アプリの URL」になっているか |

動きの記録は、次のコマンドで見られます。

```bash
npx void project logs
```

## 自分のパソコンで試す

LINE にも Cloudflare にもつながずに、作り物のデータで管理画面を見られます。

1. `.env` というファイルを作り、作り物の値を入れる。

   ```bash
   printf 'LINE_CHANNEL_ACCESS_TOKEN=dummy-token\nLINE_CHANNEL_SECRET=dummy-secret\nAPI_KEY=local-dev-key\nLIFF_URL=https://liff.line.me/0000000000-dummy\nLINE_LOGIN_CHANNEL_ID=0000000000\n' > .env
   ```

2. 作り物のデータを入れる。

   ```bash
   npm run db:seed
   ```

3. 開発用のサーバーを起動する。

   ```bash
   npm run dev
   ```

4. 表示された URL の `/admin/login` を開き、`local-dev-key` でログインする。

- `.env` に、本物のトークンやシークレットを入れないでください。

## 開発する人へ

- 開発の手順と決まりは [CLAUDE.md](CLAUDE.md) と [AGENTS.md](AGENTS.md) にあります。Claude Code や Codex も、同じものを読みます。
- テストは `npm test`、型の検査は `npm run typecheck`、組み立ては `npm run build` です。CI は無いので、Pull Request を出す前に手元で 3 つとも通してください。
- 直したいことや作りたいものは、先に Issue で相談してください。小さな修正なら、そのまま Pull Request を出してかまいません。

## 安全のために

- 脆弱性の報告の仕方と、このアプリが守るものは [SECURITY.md](SECURITY.md) にあります。
- `API_KEY` を知っている人は、owner としてすべての操作ができます。人に見せないでください。漏れたら、新しい値を `npx void secret put API_KEY` で入れ直します。

## line-harness-oss との関係

line-cast は、[line-harness-oss](https://github.com/Shudesu/line-harness-oss)（MIT、著作権 Shudesu）v0.24.1 の仕様とデータの形を受け継ぎ、コードを 0 から書き直したものです。

- **受け継いだもの。** API（パス、メソッド、リクエストとレスポンスの形、状態コード、エラーの文）、89 のテーブルの形（[0000_baseline.sql](db/migrations/0000_baseline.sql)）、配った URL の形（`/t/:linkId`、`/r/:ref`、`/auth/line`）、ヘッダの名前です。line-harness-oss 向けの MCP サーバーやスクリプトと、line-harness-oss の D1 を、そのまま使えるようにするためです。
- **受け継がなかったもの。** コードと、管理画面の見た目（デジタル庁デザインシステムに沿って作り直しました）。プラグインマーケット、アップデートのお知らせ、自動更新、`create-line-harness`、`/docs` も入れていません。更新は `git pull` と配備で行います。`POST /api/public/media-inquiries` は、問い合わせの個人情報を外部のフォーム送信サービス経由で第三者のアドレスへ送る口だったので、作っていません。
- **直したもの。** line-harness-oss v0.24.1 で見つけた認証の穴と不具合を、写さずに直しています。
  - 認証なしで送信とデータの書き換えができた `POST /api/meet-callback` に、認証を付けた。
  - 計測リンク `/t/:linkId` は、URL の `?f=`・`?lu=` を信じず、署名か、LINE が検証した ID トークンで友だちを特定する。
  - LINE、受信、Stripe の Webhook で、署名の確認と再送の防止をそろえた。OAuth の state には、署名と有効期限を付けた。
  - 画像のパスに `/` や `..` を通さない。`/line-api/*` のプロキシは、許可したメソッドとパスだけを通す。
  - QR を外部のサービスでなく Worker の中で作る。広告のアクセストークンを応答で伏せる。Google の refresh token を暗号化して保存する。
  - すべての変更の操作で、サーバーが役割（owner・admin・staff）を検査する。
  - リマインダとシナリオを二重に送らない。定期実行が 6 時間ごとに 2 回走らないようにした。
  - 一斉配信のセグメントを保存して送信に使う。返信と一斉配信も、宛先が分かるものは送信の記録に残す。
  - リマインダとオートメーションは、選んでいるアカウントで作る。緊急停止は、1 つでも失敗したらそう表示する。足りなかった編集と削除の画面を足した。

## ライセンス

- MIT です。[LICENSE](LICENSE) を見てください。line-harness-oss の著作権表示も、LICENSE に残しています。
