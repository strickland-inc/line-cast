// vite.config.ts の test.setupFiles。全テストの前に読まれる。
// - `void/db` の `db` を、テストごとに作り直すメモリ上の SQLite（db/migrations を全部当てたもの）にする
// - `void/env` の `env` を、テスト用の値にする（テストごとに既定値へ戻す）
// - fetch を LINE の API の代わりにする（LINE 以外のホストは例外）
// - レート制限の数を消す
import { afterEach, beforeAll, beforeEach, vi } from 'vite-plus/test';

// 開発者のシェルが LINE のトークンを環境変数で持っていることがある。テストの中からは見えなくする
for (const key of Object.keys(process.env)) {
  if (/^(LINE_|API_KEY$|LEGACY_API_KEY$|ADMIN_|STRIPE_|GOOGLE_)/.test(key)) delete process.env[key];
}

vi.mock('void/db', async () => {
  const drizzle = await import('drizzle-orm');
  const { dbProxy, createDbForTest } = await import('./db');
  return {
    ...drizzle,
    db: dbProxy,
    createDb: createDbForTest,
    setSession: () => {},
    getBookmark: () => null,
  };
});

vi.mock('void/env', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const { testEnv } = await import('./env');
  return { ...original, env: testEnv };
});

beforeAll(async () => {
  const { loadSchema } = await import('./db');
  await loadSchema();
});

beforeEach(async () => {
  const [{ resetTestDb }, { resetEnv }, { lineApi, installLineMock }, { resetTestBindings }, { resetRateLimits }] =
    await Promise.all([
      import('./db'),
      import('./env'),
      import('./line'),
      import('./app'),
      import('../../src/server/rate-limit'),
    ]);
  resetTestDb();
  resetEnv();
  resetTestBindings();
  resetRateLimits();
  lineApi.reset();
  installLineMock();
});

afterEach(() => {
  vi.unstubAllGlobals();
});
