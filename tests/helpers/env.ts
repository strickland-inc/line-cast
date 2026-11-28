// テストの環境変数。setup.ts が `void/env` の `env` をこれに差し替え、テストごとに既定値へ戻す。
// 値は全部テスト用の作り物。本番のトークンを入れない。
/** env の API_KEY に入れる作り物の値。テストからはこの名前で参照する */
export const FAKE_ENV_KEY = 'test-env-api-key';

export const TEST_ENV_DEFAULTS: Readonly<Record<string, string | undefined>> = Object.freeze({
  LINE_CHANNEL_ACCESS_TOKEN: 'test-env-channel-token',
  LINE_CHANNEL_SECRET: 'test-env-channel-secret',
  API_KEY: FAKE_ENV_KEY,
  LEGACY_API_KEY: undefined,
  LIFF_URL: 'https://liff.line.me/0000000000-test',
  LINE_LOGIN_CHANNEL_ID: '1000000000',
  LINE_LOGIN_CHANNEL_SECRET: 'test-login-secret',
  WORKER_URL: undefined,
  ADMIN_ORIGIN: undefined,
  ADMIN_ALLOW_CROSS_SITE: undefined,
  ADMIN_COOKIE_SAMESITE: undefined,
});

export const testEnv: Record<string, string | undefined> = { ...TEST_ENV_DEFAULTS };

/** テストの中で env を変える。次のテストの前に既定値へ戻る */
export function setEnv(values: Record<string, string | undefined>): void {
  Object.assign(testEnv, values);
}

export function resetEnv(): void {
  for (const key of Object.keys(testEnv)) delete testEnv[key];
  Object.assign(testEnv, TEST_ENV_DEFAULTS);
}
