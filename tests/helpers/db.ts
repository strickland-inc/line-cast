import { drizzle, type DrizzleD1Database } from 'drizzle-orm/d1';
import { createTestD1, type TestD1Database } from './d1';

type Schema = typeof import('@schema');

let schema: Schema | null = null;
let current: { d1: TestD1Database; db: DrizzleD1Database<Schema> } | null = null;

export async function loadSchema(): Promise<void> {
  schema ??= await import('@schema');
}

function ensure() {
  if (!schema) throw new Error('tests/helpers/setup.ts が読み込まれていない（vite.config.ts の test.setupFiles）');
  current ??= (() => {
    const d1 = createTestD1();
    return { d1, db: drizzle(d1 as unknown as D1Database, { schema }) };
  })();
  return current;
}

export function resetTestDb(): void {
  current?.d1.close();
  current = null;
}

export function testDb(): DrizzleD1Database<Schema> {
  return ensure().db;
}

export function testD1(): TestD1Database {
  return ensure().d1;
}

export const dbProxy = new Proxy({} as DrizzleD1Database<Schema>, {
  get(_target, prop) {
    if (prop === 'then') return undefined;
    const db = testDb();
    const value = Reflect.get(db, prop, db);
    return typeof value === 'function' ? value.bind(db) : value;
  },
});

export function createDbForTest(d1: unknown): DrizzleD1Database<Schema> {
  return drizzle(d1 as D1Database, { schema: schema! });
}
