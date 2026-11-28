// `?` の位置に値を当てた SQL を Drizzle の SQL にする。マイルの条件つき INSERT は
// 述語を組み合わせて作るので、テンプレートリテラルより読みやすい。文字列リテラルの中に `?` を書かない。
import { sql, type SQL } from 'void/db';

export function rawSql(text: string, values: readonly unknown[] = []): SQL {
  const parts = text.split('?');
  if (parts.length - 1 !== values.length) {
    throw new Error(`rawSql: ${parts.length - 1} placeholders but ${values.length} values`);
  }
  const chunks: SQL[] = [];
  parts.forEach((part, i) => {
    chunks.push(sql.raw(part));
    if (i < values.length) chunks.push(sql`${values[i] === undefined ? null : values[i]}`);
  });
  return sql.join(chunks);
}
