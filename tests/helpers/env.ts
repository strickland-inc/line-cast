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

export function setEnv(values: Record<string, string | undefined>): void {
  Object.assign(testEnv, values);
}

export function resetEnv(): void {
  for (const key of Object.keys(testEnv)) delete testEnv[key];
  Object.assign(testEnv, TEST_ENV_DEFAULTS);
}
