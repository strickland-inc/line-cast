// テストの DB。テストごとに、db/migrations を全部当てたメモリ上の SQLite を作り直す。
// setup.ts が `void/db` の `db` をここの testDb に差し替えるので、ルートと処理のコードがそのまま本物の SQL を流す。
import { drizzle, type DrizzleD1Database } from 'drizzle-orm/d1';
import { createTestD1, type TestD1Database } from './d1';

type Schema = typeof import('@schema');

let schema: Schema | null = null;
let current: { d1: TestD1Database; db: DrizzleD1Database<Schema> } | null = null;

/** setup.ts が最初に1回呼ぶ（schema は void/db の差し替えが済んでから読む） */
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

/** 次に使うときに作り直す（setup.ts の beforeEach） */
export function resetTestDb(): void {
  current?.d1.close();
  current = null;
}

/** いまのテストの Drizzle。`void/db` の `db` と同じもの */
export function testDb(): DrizzleD1Database<Schema> {
  return ensure().db;
}

/** いまのテストの D1（`c.env.DB` に入るもの）。生の SQL を流すときに使う */
export function testD1(): TestD1Database {
  return ensure().d1;
}

/** `void/db` の `db` の代わり。参照のたびに、いまのテストの DB に委ねる */
export const dbProxy = new Proxy({} as DrizzleD1Database<Schema>, {
  get(_target, prop) {
    if (prop === 'then') return undefined;
    const db = testDb();
    const value = Reflect.get(db, prop, db);
    return typeof value === 'function' ? value.bind(db) : value;
  },
});

/** `createDb(d1)` の代わり */
export function createDbForTest(d1: unknown): DrizzleD1Database<Schema> {
  return drizzle(d1 as D1Database, { schema: schema! });
}
