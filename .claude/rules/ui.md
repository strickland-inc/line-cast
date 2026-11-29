# 画面

管理画面と公開ページは、デジタル庁デザインシステムとウェブアクセシビリティ導入ガイドブックに従う。スタイルは Void の標準どおり素の CSS（Tailwind、CSS-in-JS、UI ライブラリを入れない）。

| するとき | 守ること |
|---|---|
| 色、文字、余白、角丸を決める | `src/styles/tokens.css` の CSS 変数だけを使う。値を直に書かない。トークンはデジタル庁デザインシステムの値。ただし強調色は LINE の緑（`--color-primitive-line-green-*`、基準 #06C755） |
| 強調色（LINE の緑）を使う | 塗りの面は `--lc-color-key`（500〜700）で、文字は墨の `--lc-color-text-on-key`。白い文字を載せない（#06C755 に白は 2.26:1）。白地の緑の文字とリンクは `--lc-color-key-text`・`--lc-color-link`（800 以上）、白地の線と印は `--lc-color-key-line`（700）。赤・黒の面の白い文字は `--lc-color-text-inverse` |
| デジタル庁の値から外したもの | 強調色のほか、フォーカスの枠（濃い緑の外枠と薄い緑の輪）、押下中のリンク（line-green-1000）、送信の吹き出し（LINE の緑）。理由は `tokens.css` の注記にある |
| 緑の面に緑の文字を載せる | 薄い緑の面（`--lc-color-key-outline-hover-bg` 200 など）には 800 の文字を載せない（4.25:1）。ホバーで面を替えるなら文字も `--lc-color-key-text-hover` に替えるか、面を `--lc-color-bg-hover`（50）にする |
| 成功と強調を見分ける | 成功はデジタル庁の深い緑（`--lc-color-success`）で、強調の LINE の緑と分ける。バッジとお知らせは、色だけでなくアイコンと文言で区別する（成功はチェック。情報はチェック以外の印で、既定は時計か点） |
| 色の組み合わせを足す | `tests/ui/contrast.test.ts` の `pairs` に足し、比を数えて通す |
| 書体 | Noto Sans JP。本文 16px 以上（表の中でも 14px 未満にしない）、行間 1.7 前後 |
| コントラスト | 文字は 4.5:1 以上、大きな文字と部品の境界は 3:1 以上 |
| 部品を作る | `src/ui/` の共通部品（ボタン、入力、表、ダイアログ、通知、ページの見出し）を使う。画面ごとに似た部品を作らない |
| 操作 | すべての操作をキーボードでできるようにする。フォーカスの枠を消さない。ダイアログはフォーカスを閉じ込め、Esc で閉じる |
| フォーム | 入力欄には見える `<label>`。必須は文字で示す。誤りは欄の近くに文で出し、`aria-describedby` で結ぶ |
| 状態 | 読み込み中、空、失敗の3つを画面ごとに用意する。色だけで状態を伝えない（文字かアイコンを添える） |
| 見出し | 画面ごとに `<h1>` を1つ。見出しの順を飛ばさない。見出しは体言止めか「である調」 |
| データの取り方 | 管理画面は `pages/admin/*.server.ts` の loader と action で `src/server/` を直接呼ぶ。ブラウザから自前の API を fetch しない（リアルタイム更新が要る画面を除く） |

## 管理画面の枠の使い方

| するとき | 使うもの |
|---|---|
| 枠のデータを得る | `middleware/07.admin-shell.ts` が /admin の全ページで1回だけ読み、shared の `adminShell` に入れる。未ログインは `/admin/login?next=` へ送る。画面で読み直さない |
| 役割を見る | loader・action の先頭の `const staff = await requirePageStaff(c, ...役割)`。`staff.role` は owner・admin・staff。権限の無いボタンは loader が返す `canXxx` で出し分け、action でも同じ役割を要る |
| 選択中のアカウントで絞る | `await readSelectedAccountId(c)`（`src/server/admin-shell`）。`string \| null`（有効なアカウントが0件のときだけ null）。名前が要るなら `readSelectedAccount(c)` |
| 部品の中で読む | `useAdminShell()`（`src/ui/shell/useAdminShell`）の `staff`・`selectedAccountId`・`accounts` |
| アカウントを切り替える | 枠が `POST /admin/select-account`（`accountId`・`returnTo`）を送り、cookie `lc_account` に入れて `returnTo` へ戻す。画面は cookie を読み書きしない。切り替えると loader が動き直す |
| shared に項目を足す | `src/server/admin-shell` の `AdminSharedData` に足す。`declare module 'void'` の `shared` を別に書かない |
| 枠を付けないページ | `export const layout = 'bare'`。認証を外すパスは `src/server/admin-shell` の `UNGUARDED` に足す |

## 出典

- デジタル庁デザインシステム https://design.digital.go.jp/
- ウェブアクセシビリティ導入ガイドブック https://www.digital.go.jp/resources/introduction-to-web-accessibility-guidebook
