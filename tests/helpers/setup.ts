import { afterEach, beforeAll, beforeEach, vi } from 'vite-plus/test';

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
