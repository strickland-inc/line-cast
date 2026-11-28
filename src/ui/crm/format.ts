// メインの画面（ホーム、友だち、タグ、個別チャット）で使う表示の書式。時刻は JST で出す。

const JST = 'Asia/Tokyo';

/** 保存されている時刻（`…+09:00` か、末尾なしの JST）を Date にする。読めなければ null */
export function parseStoredTime(value: string | null | undefined): Date | null {
  if (!value) return null;
  const hasZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(value);
  const date = new Date(hasZone ? value : `${value.replace(' ', 'T')}+09:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** 「たった今 / N分前 / N時間前 / N日前」 */
export function formatRelative(value: string | null | undefined, now: Date = new Date()): string {
  const date = parseStoredTime(value);
  if (!date) return '';
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return 'たった今';
  if (minutes < 60) return `${minutes}分前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}時間前`;
  return `${Math.floor(hours / 24)}日前`;
}

const dateFormat = new Intl.DateTimeFormat('ja-JP', { timeZone: JST, year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFormat = new Intl.DateTimeFormat('ja-JP', { timeZone: JST, hour: '2-digit', minute: '2-digit' });
const dateTimeFormat = new Intl.DateTimeFormat('ja-JP', {
  timeZone: JST,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

/** YYYY/MM/DD */
export function formatDate(value: string | null | undefined): string {
  const date = parseStoredTime(value);
  return date ? dateFormat.format(date) : '';
}

/** HH:MM */
export function formatTime(value: string | null | undefined): string {
  const date = parseStoredTime(value);
  return date ? timeFormat.format(date) : '';
}

/** YYYY/MM/DD HH:MM */
export function formatDateTime(value: string | null | undefined): string {
  const date = parseStoredTime(value);
  return date ? dateTimeFormat.format(date) : '';
}

/** `<time dateTime>` に入れる ISO の形 */
export function isoTime(value: string | null | undefined): string | undefined {
  return parseStoredTime(value)?.toISOString();
}

const countFormat = new Intl.NumberFormat('ja-JP');

export function formatCount(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : countFormat.format(value);
}

/** 前日比などの差。「+12」「-3」「±0」 */
export function formatDelta(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  if (value === 0) return '±0';
  return `${value > 0 ? '+' : '-'}${countFormat.format(Math.abs(value))}`;
}

export function displayNameOf(name: string | null | undefined): string {
  return name && name.trim() ? name : '名前なし';
}

const typeLabel: Record<string, string> = {
  image: '画像',
  flex: 'Flex メッセージ',
  sticker: 'スタンプ',
  video: '動画',
  audio: '音声',
  file: 'ファイル',
  location: '位置情報',
  carousel: 'カルーセル',
  template: 'テンプレート',
  postback: 'ボタンの操作',
};

const RICH_MENU_SWITCH = /^switch-to-[0-9a-f-]{36}$/i;

/** 一覧の抜粋。テキストは本文、それ以外は種別名。リッチメニュー切替の postback 文字列は「リッチメニュー切替」 */
export function messagePreview(type: string | null | undefined, content: string | null | undefined): string {
  if (!type || type === 'text') {
    if (!content) return '';
    return RICH_MENU_SWITCH.test(content.trim()) ? 'リッチメニュー切替' : content;
  }
  return `[${typeLabel[type] ?? type}]`;
}

export function isRichMenuSwitch(type: string, content: string): boolean {
  return type === 'text' && RICH_MENU_SWITCH.test(content.trim());
}
