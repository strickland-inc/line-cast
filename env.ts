// Worker が読む環境変数と secret。line-harness-oss と同じ名前を使う。
// 数値や真偽の値は「不正なら無視する」読み方なので、ここでは文字列で受け、使う側で解釈する。
// 作らない機能（自動更新、リリースマニフェスト）の変数は置かない。
import { defineEnv, string } from 'void/env';

export default defineEnv({
  // LINE Messaging API（line_accounts に行が無いときの既定アカウント）
  LINE_CHANNEL_ACCESS_TOKEN: string(),
  // webhook 署名の照合の早道。ウェビナー視聴トークンとアカウント間トークンの HMAC 鍵にも使う
  LINE_CHANNEL_SECRET: string(),
  // owner として通る API キー。管理画面と MCP のログイン
  API_KEY: string(),
  // API キーを替えるときの旧キー
  LEGACY_API_KEY: string().optional(),
  // https://liff.line.me/<LIFF ID>
  LIFF_URL: string(),
  // 既定の LINE ログインチャネル
  LINE_LOGIN_CHANNEL_ID: string(),
  // 既定の LINE ログインの secret。setup は入れない
  LINE_LOGIN_CHANNEL_SECRET: string().optional(),
  // Worker の URL。リンク生成とクロスサイトの判定。無ければリクエストの origin を使う
  WORKER_URL: string().optional(),

  // 管理画面の cookie と CORS（src/server/auth/admin-config.ts）
  ADMIN_ORIGIN: string().optional(),
  ADMIN_ALLOW_CROSS_SITE: string().optional(),
  ADMIN_COOKIE_SAMESITE: string().optional(),
  ADMIN_SSO_SECRET: string().optional(),
  ADMIN_PUBLIC_URL: string().optional(),
  WORKER_PUBLIC_URL: string().optional(),

  // Google カレンダー
  GOOGLE_SERVICE_ACCOUNT_EMAIL: string().optional(),
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: string().optional(),
  GOOGLE_OAUTH_CLIENT_ID: string().optional(),
  GOOGLE_OAUTH_CLIENT_SECRET: string().optional(),
  // Google の refresh token の暗号化鍵
  TOKEN_ENCRYPTION_KEY: string().optional(),
  // POST /api/meet-callback をヘッダで照合する共有秘密
  MEET_CALLBACK_SECRET: string().optional(),

  // Stripe の署名検証。無ければ webhook を 401 で拒む
  STRIPE_WEBHOOK_SECRET: string().optional(),

  // X Harness・IG Harness との連携
  X_HARNESS_URL: string().optional(),
  IG_HARNESS_URL: string().optional(),
  IG_HARNESS_LINK_SECRET: string().optional(),

  // messages_log の保持日数。未設定か不正なら無期限
  LOG_RETENTION_DAYS: string().optional(),
  // 自前の上限。未設定か不正なら制限しない
  QUOTA_FRIENDS_MAX: string().optional(),
  QUOTA_MONTHLY_MESSAGES_MAX: string().optional(),
  QUOTA_NOTICE_URL: string().optional(),

  // Worker が配る LIFF・予約の画面が読む値（ブラウザに埋め込まれる。秘密ではない）
  VITE_LIFF_ID: string().optional(),
  VITE_CALENDAR_CONNECTION_ID: string().optional(),
});
