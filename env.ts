import { defineEnv, string } from 'void/env';

export default defineEnv({
  LINE_CHANNEL_ACCESS_TOKEN: string(),
  LINE_CHANNEL_SECRET: string(),
  API_KEY: string(),
  LEGACY_API_KEY: string().optional(),
  LIFF_URL: string(),
  LINE_LOGIN_CHANNEL_ID: string(),
  LINE_LOGIN_CHANNEL_SECRET: string().optional(),
  WORKER_URL: string().optional(),

  ADMIN_ORIGIN: string().optional(),
  ADMIN_ALLOW_CROSS_SITE: string().optional(),
  ADMIN_COOKIE_SAMESITE: string().optional(),
  ADMIN_SSO_SECRET: string().optional(),
  ADMIN_PUBLIC_URL: string().optional(),
  WORKER_PUBLIC_URL: string().optional(),

  GOOGLE_SERVICE_ACCOUNT_EMAIL: string().optional(),
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: string().optional(),
  GOOGLE_OAUTH_CLIENT_ID: string().optional(),
  GOOGLE_OAUTH_CLIENT_SECRET: string().optional(),
  TOKEN_ENCRYPTION_KEY: string().optional(),
  MEET_CALLBACK_SECRET: string().optional(),

  STRIPE_WEBHOOK_SECRET: string().optional(),

  X_HARNESS_URL: string().optional(),
  IG_HARNESS_URL: string().optional(),
  IG_HARNESS_LINK_SECRET: string().optional(),

  LOG_RETENTION_DAYS: string().optional(),
  QUOTA_FRIENDS_MAX: string().optional(),
  QUOTA_MONTHLY_MESSAGES_MAX: string().optional(),
  QUOTA_NOTICE_URL: string().optional(),

  VITE_LIFF_ID: string().optional(),
  VITE_CALENDAR_CONNECTION_ID: string().optional(),
});
