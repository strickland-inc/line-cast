// ウェビナーの画面で使う型と、開催スケジュール・時間・コメントの変換。画面とテストの両方から使う純粋な関数だけを置く。
import { formatDateTime, jstParts } from '../format';

export interface ScheduleRule {
  type: 'daily' | 'weekly' | 'once';
  /** HH:MM（JST、daily と weekly） */
  time?: string;
  /** 0=日〜6=土（weekly） */
  days?: number[];
  /** ISO 8601（once） */
  at?: string;
}

export type WebinarStatus = 'draft' | 'active' | 'archived';

export interface WebinarSummary {
  id: string;
  title: string;
  slug: string;
  status: WebinarStatus;
  videoPrefix: string | null;
  durationSeconds: number;
  schedule: ScheduleRule[];
  cta: unknown;
}

export const STATUS_LABEL: Record<WebinarStatus, string> = {
  draft: '下書き',
  active: '公開中',
  archived: 'アーカイブ',
};

export const STATUS_TONE: Record<WebinarStatus, 'neutral' | 'success' | 'warning'> = {
  draft: 'neutral',
  active: 'success',
  archived: 'warning',
};

export const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'] as const;

export function timeToMinutes(value: string): number {
  const [h, m] = value.split(':').map(Number);
  return (Number.isFinite(h) ? h! : 0) * 60 + (Number.isFinite(m) ? m! : 0);
}

export function minutesToTime(value: number): string {
  const n = ((value % 1440) + 1440) % 1440;
  return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
}

function pad(time: string): string {
  return minutesToTime(timeToMinutes(time));
}

export interface DailyOverview {
  times: string[];
  start: string;
  end: string;
  /** 等間隔でなければ null */
  interval: number | null;
}

export function dailyOverview(rules: ScheduleRule[]): DailyOverview | null {
  const times = rules
    .filter((r) => r.type === 'daily' && r.time)
    .map((r) => pad(r.time!))
    .sort((a, b) => timeToMinutes(a) - timeToMinutes(b));
  if (times.length === 0) return null;
  const gaps = times.slice(1).map((t, i) => timeToMinutes(t) - timeToMinutes(times[i]!));
  const uniform = gaps.length > 0 && gaps.every((g) => g === gaps[0]) && gaps[0]! > 0;
  return { times, start: times[0]!, end: times[times.length - 1]!, interval: uniform ? gaps[0]! : null };
}

/** 一括設定の枠を作る。終了を含める。start < end と間隔 > 0 は呼ぶ側で確かめる */
export function bulkDailyTimes(start: string, end: string, interval: number): string[] {
  const out: string[] = [];
  for (let m = timeToMinutes(start); m <= timeToMinutes(end); m += interval) out.push(minutesToTime(m));
  return out;
}

/** 「毎日 10:00〜22:00・60分間隔（13枠）」「毎週月・水 20:00」「2026/12/01 20:00（単発）」の並び */
export function describeSchedule(rules: ScheduleRule[]): string[] {
  const parts: string[] = [];
  const daily = dailyOverview(rules);
  if (daily) {
    if (daily.times.length === 1) parts.push(`毎日 ${daily.start}`);
    else if (daily.interval) parts.push(`毎日 ${daily.start}〜${daily.end}・${daily.interval}分間隔（${daily.times.length}枠）`);
    else parts.push(`毎日 ${daily.start}〜${daily.end}（${daily.times.length}枠）`);
  }
  for (const rule of rules) {
    if (rule.type === 'weekly' && rule.time) {
      const days = [...(rule.days ?? [])].sort((a, b) => a - b).map((d) => WEEKDAYS[d] ?? '');
      parts.push(`毎週${days.join('・')} ${pad(rule.time)}`);
    } else if (rule.type === 'once' && rule.at) {
      parts.push(`${formatDateTime(rule.at)}（単発）`);
    }
  }
  return parts;
}

/** 毎日の枠の一括設定の初期値。毎日の枠が無ければ 0:00〜23:30 の 30 分間隔 */
export function inferBulk(rules: ScheduleRule[]): { start: string; end: string; interval: number } {
  const daily = dailyOverview(rules);
  if (!daily) return { start: '00:00', end: '23:30', interval: 30 };
  return { start: daily.start, end: daily.end, interval: daily.interval && [30, 60, 120].includes(daily.interval) ? daily.interval : 60 };
}

export function onceToLocal(at: string | undefined): string {
  const p = jstParts(at);
  return p ? `${p.y}-${p.mo}-${p.d}T${p.h}:${p.mi}` : '';
}

// ─── 時間 ────────────────────────────────────────────────────────────────────

/** 秒を「45:00」。1 時間以上は「1:05:00」。負は開始前の待機ルーム（-5:30） */
export function formatClock(sec: number): string {
  const sign = sec < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(sec));
  const h = Math.floor(abs / 3600);
  const m = Math.floor((abs % 3600) / 60);
  const s = abs % 60;
  return h > 0 ? `${sign}${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${sign}${m}:${String(s).padStart(2, '0')}`;
}

/** CTA の保存の形（分:秒）。秒が 60 を超えても分に繰り上げる */
export function formatMinSec(sec: number): string {
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

/** 「45:00」か秒数。読めなければ null */
export function parseMinSec(value: string): number | null {
  const text = value.trim();
  const m = /^(\d+):([0-5]?\d)$/.exec(text);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  return Math.floor(Number(text));
}

// ─── サクラコメント ──────────────────────────────────────────────────────────

export const COMMENT_MIN_SECONDS = -3600;
export const COMMENT_BODY_MAX = 500;
export const COMMENT_NAME_MAX = 50;

export interface SakuraComment {
  atSeconds: number;
  authorName: string;
  body: string;
}

/** 1 行を検査する。正しければ { row }、誤りなら { error }（行番号は呼ぶ側が付ける） */
export function checkComment(raw: unknown): { row: SakuraComment } | { error: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { error: 'オブジェクトではありません' };
  const rec = raw as Record<string, unknown>;
  const atSeconds = Math.floor(Number(rec.atSeconds));
  if (rec.atSeconds === '' || rec.atSeconds === null || rec.atSeconds === undefined || !Number.isFinite(atSeconds) || atSeconds < COMMENT_MIN_SECONDS) {
    return { error: `atSeconds は ${COMMENT_MIN_SECONDS} 以上の数にしてください` };
  }
  const authorName = typeof rec.authorName === 'string' ? rec.authorName.trim() : '';
  if (!authorName) return { error: 'authorName が空です' };
  if (authorName.length > COMMENT_NAME_MAX) return { error: `authorName が ${COMMENT_NAME_MAX} 字を超えています` };
  const body = typeof rec.body === 'string' ? rec.body.trim() : '';
  if (!body) return { error: 'body が空です' };
  if (body.length > COMMENT_BODY_MAX) return { error: `body が ${COMMENT_BODY_MAX} 字を超えています` };
  return { row: { atSeconds, authorName, body } };
}

/** JSON の一括インポート。配列でない、行が不正なら、行番号つきの文を返す */
export function parseCommentImport(text: string): { rows: SakuraComment[] } | { error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return { error: `JSON として読めません（${e instanceof Error ? e.message : String(e)}）` };
  }
  if (!Array.isArray(parsed)) return { error: 'JSON は配列にしてください' };
  const rows: SakuraComment[] = [];
  for (let i = 0; i < parsed.length; i++) {
    const checked = checkComment(parsed[i]);
    if ('error' in checked) return { error: `${i + 1}行目が不正です。${checked.error}` };
    rows.push(checked.row);
  }
  return { rows };
}

// ─── 動画のアップロード ──────────────────────────────────────────────────────

export const UPLOAD_EXTENSIONS = ['.m3u8', '.ts'];
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

export interface PlannedFile {
  /** 動画のフォルダからの相対（例 `720p/seg_001.ts`） */
  path: string;
  file: File;
}

export interface UploadPlan {
  files: PlannedFile[];
  /** 対象外の拡張子で除いたファイル */
  skipped: string[];
  /** アップロードする前に分かる問題 */
  problems: string[];
}

/** 選んだファイルから、置く場所を決める。フォルダを選んだときは先頭のフォルダ名を外す */
export function planUpload(files: File[]): UploadPlan {
  const plan: UploadPlan = { files: [], skipped: [], problems: [] };
  for (const file of files) {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const parts = rel.split('/');
    const path = parts.length > 1 ? parts.slice(1).join('/') : rel;
    if (!UPLOAD_EXTENSIONS.some((ext) => path.endsWith(ext))) {
      plan.skipped.push(rel);
      continue;
    }
    if (file.size > MAX_UPLOAD_BYTES) plan.problems.push(`${rel} は 20MB を超えています。`);
    plan.files.push({ path, file });
  }
  plan.files.sort((a, b) => a.path.localeCompare(b.path));
  if (plan.files.length > 0 && !plan.files.some((f) => f.path === 'master.m3u8')) {
    plan.problems.push('動画のフォルダの直下に master.m3u8 がありません。');
  }
  return plan;
}
