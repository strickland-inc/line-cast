// 時刻の書き方。形は `YYYY-MM-DDTHH:mm:ss.sss+09:00`（line-harness-oss と同じ。既存の列と文字列で比べるため）。
const JST_OFFSET_MS = 9 * 60 * 60_000;

export function jstNow(): string {
  return toJstString(new Date());
}

export function toJstString(date: Date): string {
  const jst = new Date(date.getTime() + JST_OFFSET_MS);
  return jst.toISOString().slice(0, -1) + '+09:00';
}
