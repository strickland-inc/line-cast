// D1Database の代わり。Node 24 の node:sqlite の上に、D1 の prepare・bind・all・first・run・raw・batch を載せる。
// Drizzle の D1 ドライバ（drizzle-orm/d1）はこれをそのまま使えるので、本番と同じ SQL がテストで走る。
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync, type StatementSync } from 'node:sqlite';

type Value = null | number | bigint | string | Uint8Array;

const MIGRATIONS_DIR = fileURLToPath(new URL('../../db/migrations/', import.meta.url));
let migrationsSql: string | null = null;

/** db/migrations の SQL を名前の順（baseline、その後に足した分）につなげる。本番の `void db migrate` と同じ順 */
function readMigrations(): string {
  return readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => readFileSync(`${MIGRATIONS_DIR}${name}`, 'utf8'))
    .join(';\n');
}

function toSqlite(value: unknown): Value {
  if (value === undefined) throw new TypeError("D1_TYPE_ERROR: Type 'undefined' not supported for value 'undefined'");
  if (value === null || typeof value === 'number' || typeof value === 'bigint' || typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  throw new TypeError(`D1_TYPE_ERROR: Type '${typeof value}' not supported`);
}

function meta(changes = 0, lastRowId = 0) {
  return { duration: 0, changes, last_row_id: lastRowId, rows_read: 0, rows_written: changes, changed_db: changes > 0, size_after: 0 };
}

export class TestD1PreparedStatement {
  constructor(
    private readonly sqlite: DatabaseSync,
    readonly sql: string,
    private readonly params: Value[] = [],
  ) {}

  bind(...values: unknown[]): TestD1PreparedStatement {
    return new TestD1PreparedStatement(this.sqlite, this.sql, values.map(toSqlite));
  }

  private statement(): StatementSync {
    return this.sqlite.prepare(this.sql);
  }

  /** 行を返す文なら all、返さない文なら run と同じ結果を返す（batch 用） */
  execute() {
    const stmt = this.statement();
    if (stmt.columns().length > 0) {
      const results = stmt.all(...this.params) as Record<string, unknown>[];
      return { success: true as const, results, meta: meta() };
    }
    const info = stmt.run(...this.params);
    return { success: true as const, results: [] as Record<string, unknown>[], meta: meta(Number(info.changes), Number(info.lastInsertRowid)) };
  }

  async all<T = Record<string, unknown>>() {
    return this.execute() as { success: true; results: T[]; meta: ReturnType<typeof meta> };
  }

  async run() {
    return this.execute();
  }

  async first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
    const row = (this.execute().results[0] ?? null) as Record<string, unknown> | null;
    if (!row) return null;
    return (column ? row[column] : row) as T;
  }

  async raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<T[]> {
    const stmt = this.statement();
    if (stmt.columns().length === 0) {
      stmt.run(...this.params);
      return [];
    }
    stmt.setReturnArrays(true);
    const rows = stmt.all(...this.params) as unknown as T[];
    if (options?.columnNames) return [stmt.columns().map((c) => c.name) as unknown as T, ...rows];
    return rows;
  }
}

export class TestD1Database {
  readonly sqlite: DatabaseSync;

  constructor() {
    this.sqlite = new DatabaseSync(':memory:');
    // D1 は外部キーを既定で検査する
    this.sqlite.exec('PRAGMA foreign_keys = ON;');
  }

  /** db/migrations の全部（0000_baseline.sql と、足した migration）を当てる */
  applyBaseline(): this {
    migrationsSql ??= readMigrations();
    this.sqlite.exec(migrationsSql);
    return this;
  }

  prepare(sql: string): TestD1PreparedStatement {
    return new TestD1PreparedStatement(this.sqlite, sql);
  }

  /** D1 と同じく、全部を1つのトランザクションで流す。1つでも失敗すれば全部を戻す */
  async batch(statements: TestD1PreparedStatement[]) {
    this.sqlite.exec('BEGIN');
    try {
      const results = statements.map((s) => s.execute());
      this.sqlite.exec('COMMIT');
      return results;
    } catch (err) {
      this.sqlite.exec('ROLLBACK');
      throw err;
    }
  }

  async exec(sql: string) {
    this.sqlite.exec(sql);
    return { count: 0, duration: 0 };
  }

  /** createDb() が呼ぶ。セッションは持たないので自分を返す */
  withSession() {
    return Object.assign(this, { getBookmark: () => null });
  }

  close(): void {
    this.sqlite.close();
  }
}

export function createTestD1(): TestD1Database {
  return new TestD1Database().applyBaseline();
}
