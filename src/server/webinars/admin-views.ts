// 管理画面（pages/admin/webinars）の loader と action が使う、ウェビナーの読み取りと入力の変換。
// 業務の処理は admin.ts・assets.ts・analytics.ts を呼ぶ。ここは画面に渡す形と、日本語の誤りの文だけを持つ。
import { HTTPException } from 'hono/http-exception';
import { forms } from '@schema';
import { db } from 'void/db';
import { getWebinarAnalytics } from './analytics';
import {
  createWebinar,
  getComments,
  getCtas,
  putComments,
  putCtas,
  requireWebinar,
  serializeWebinar,
  updateWebinar,
} from './admin';
import { listUserComments, listWebinars } from './repo';
import { promoteWebinarVideo, uploadWebinarAsset } from './assets';

export type WebinarView = ReturnType<typeof serializeWebinar>;

export interface WebinarCtaSetting {
  label: string;
  url: string;
  showAtSeconds: number;
}

export interface FormOption {
  id: string;
  name: string;
  isActive: boolean;
}

export async function listWebinarViews(): Promise<WebinarView[]> {
  return (await listWebinars()).map(serializeWebinar);
}

/** 設定の CTA（cta_json）を読む。形が合わなければ null */
export function readCtaSetting(value: unknown): WebinarCtaSetting | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.label !== 'string' || typeof v.url !== 'string' || typeof v.showAtSeconds !== 'number') return null;
  return { label: v.label, url: v.url, showAtSeconds: v.showAtSeconds };
}

async function settled<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch {
    return null;
  }
}

async function listFormOptions(): Promise<FormOption[]> {
  const rows = await db.select({ id: forms.id, name: forms.name, isActive: forms.isActive }).from(forms);
  return rows.map((r) => ({ id: r.id, name: r.name, isActive: Boolean(r.isActive) }));
}

/**
 * 編集画面のデータ。分析、視聴者コメント、CTA、サクラコメント、フォームは別々に読み、
 * 1つが失敗しても画面を出す。失敗したものは null（CTA とコメントは null の間、保存を止める）。
 */
export async function loadWebinarEdit(id: string) {
  const row = await requireWebinar(id);
  const [analytics, userComments, ctas, comments, formOptions] = await Promise.all([
    settled(() => getWebinarAnalytics(row)),
    settled(async () =>
      (await listUserComments(row.id)).map((cm) => ({
        id: String(cm.id),
        friendName: typeof cm.friend_name === 'string' ? cm.friend_name : null,
        sessionStartAt: Number(cm.session_start_at),
        atSeconds: Number(cm.at_seconds),
        body: String(cm.body ?? ''),
        createdAt: String(cm.created_at ?? ''),
      })),
    ),
    settled(() => getCtas(id)),
    settled(() => getComments(id)),
    settled(listFormOptions),
  ]);
  return { webinar: serializeWebinar(row), analytics, userComments, ctas, comments, forms: formOptions };
}

// ─── 入力 ────────────────────────────────────────────────────────────────────

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
const TIME_RE = /^([01]?\d|2[0-3]):[0-5]\d$/;
const STATUSES = ['draft', 'active', 'archived'];

export interface WebinarFormInput {
  title: string;
  slug: string;
  status: string;
  videoPrefix: string;
  durationMinutes: number;
  schedule: unknown[];
  cta: { label: string; url: string; showMinutes: number } | null;
}

/** 画面の入力を検査し、管理 API と同じ body にする。誤りは日本語の文を投げる（status 400） */
export function toWebinarBody(input: Record<string, unknown>): Record<string, unknown> {
  const bad = (message: string): never => {
    throw new HTTPException(400, { message });
  };
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title) bad('タイトルを入力してください。');
  const slug = typeof input.slug === 'string' ? input.slug.trim() : '';
  if (!SLUG_RE.test(slug)) bad('slug は半角の英小文字、数字、ハイフンで、2〜64 字にしてください。先頭はハイフンにできません。');
  if (typeof input.status !== 'string' || !STATUSES.includes(input.status)) bad('状態を選んでください。');
  const minutes = Number(input.durationMinutes);
  if (!Number.isFinite(minutes) || minutes < 1) bad('動画の長さは 1 分以上にしてください。');
  if (!Array.isArray(input.schedule)) bad('開催スケジュールが正しくありません。');
  const schedule = (input.schedule as unknown[]).map((raw, i) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    const n = `開催スケジュールの ${i + 1} 行目`;
    if (r.type === 'once') {
      if (typeof r.at !== 'string' || Number.isNaN(Date.parse(r.at))) return bad(`${n}の日時を入力してください。`);
      return { type: 'once', at: r.at };
    }
    if (r.type !== 'daily' && r.type !== 'weekly') return bad(`${n}の種別が正しくありません。`);
    if (typeof r.time !== 'string' || !TIME_RE.test(r.time)) return bad(`${n}の時刻が正しくありません。`);
    if (r.type === 'daily') return { type: 'daily', time: r.time };
    const days = Array.isArray(r.days) ? r.days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6) : [];
    if (days.length === 0) return bad(`${n}の曜日を 1 つ以上選んでください。`);
    return { type: 'weekly', time: r.time, days };
  });
  let cta: Record<string, unknown> | null = null;
  if (input.cta) {
    const c = input.cta as Record<string, unknown>;
    const label = typeof c.label === 'string' ? c.label.trim() : '';
    const url = typeof c.url === 'string' ? c.url.trim() : '';
    const showMinutes = Number(c.showMinutes);
    if (!label) bad('CTA ボタンの文言を入力してください。');
    if (!/^https?:\/\//.test(url)) bad('決済ページの URL は http か https で始めてください。');
    if (!Number.isFinite(showMinutes) || showMinutes < 0) bad('CTA を出す時間は 0 分以上にしてください。');
    cta = { label, url, showAtSeconds: Math.floor(showMinutes * 60) };
  }
  const prefix = typeof input.videoPrefix === 'string' ? input.videoPrefix.trim() : '';
  return {
    title,
    slug,
    status: input.status,
    videoPrefix: prefix || null,
    durationSeconds: Math.floor(minutes * 60),
    schedule,
    cta,
  };
}

// ─── 誤りの文 ────────────────────────────────────────────────────────────────

const ERROR_TEXT: Array<[RegExp, string]> = [
  [/^title_required$/, 'タイトルを入力してください。'],
  [/^invalid_slug$/, 'slug は半角の英小文字、数字、ハイフンで、2〜64 字にしてください。'],
  [/^slug_taken$/, 'この slug はすでに別のウェビナーで使われています。別の slug にしてください。'],
  [/^invalid_status$/, '状態を選んでください。'],
  [/^invalid_duration$/, '動画の長さが正しくありません。'],
  [/^invalid_schedule$/, '開催スケジュールに正しくない行があります。'],
  [/^invalid_cta$/, 'CTA の内容が正しくありません。表示時間、見出し、ボタンの文言を確かめてください。'],
  [/^form_id_required$/, 'フォームの CTA には、フォームを選んでください。'],
  [/^invalid_url$/, 'URL の CTA には、http か https で始まる URL を入れてください。'],
  [/^form_not_found$/, '選んだフォームが見つかりません。フォームを選び直してください。'],
  [/^form_inactive$/, '選んだフォームは無効です。有効なフォームを選んでください。'],
  [/^too_many_ctas$/, 'CTA は 20 件までです。'],
  [/^ctas_required$|^comments_required$/, '保存する内容が読み取れませんでした。'],
  [/^invalid_comment$/, 'コメントに正しくない行があります。秒数（-3600 以上）、名前（50 字まで）、本文（500 字まで）を確かめてください。'],
  [/^Not found$|webinar not found/, 'ウェビナーが見つかりませんでした。一覧から開き直してください。'],
  [/revision must be digits/, 'リビジョンの番号が正しくありません。'],
  [/bad path/, 'ファイルの場所が正しくありません。'],
  [/only \.m3u8 and \.ts/, '.m3u8 と .ts のファイルだけをアップロードできます。'],
  [/file too large/, '1 ファイルは 20MB までです。'],
  [/durationSeconds/, '動画の長さは 1 分以上にしてください。'],
  [/master\.m3u8 not found/, 'master.m3u8 が見つかりません。アップロードが完了していません。'],
  [/references no variant/, 'master.m3u8 にバリアントのプレイリストが書かれていません。'],
  [/variant playlist missing/, 'master.m3u8 が指すプレイリストが足りません。アップロードが完了していません。'],
  [/references no segments/, 'プレイリストにセグメントが書かれていません。'],
  [/missing segments/, 'プレイリストが指すセグメントが足りません。アップロードが完了していません。'],
];

export function webinarErrorText(message: string, fallback = '保存できませんでした'): string {
  for (const [pattern, text] of ERROR_TEXT) if (pattern.test(message)) return text;
  return /[ぁ-んァ-ン一-龥]/.test(message) ? message : `${fallback}（${message}）。`;
}

/** 業務の処理が投げた ApiError・HTTPException の文を日本語にして投げ直す。転送はそのまま通す */
export async function runWebinar<T>(fn: () => Promise<T>, fallback?: string): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof HTTPException) {
      if (error.res) throw error;
      throw new HTTPException(error.status, { message: webinarErrorText(error.message, fallback) });
    }
    throw error;
  }
}

// ─── 書き込み ────────────────────────────────────────────────────────────────

export async function createWebinarFromInput(input: Record<string, unknown>) {
  return runWebinar(() => createWebinar(toWebinarBody(input)));
}

export async function updateWebinarFromInput(id: string, input: Record<string, unknown>) {
  return runWebinar(() => updateWebinar(id, toWebinarBody(input)));
}

export async function saveCtas(id: string, ctas: unknown) {
  return runWebinar(() => putCtas(id, { ctas }));
}

export async function saveComments(id: string, comments: unknown) {
  return runWebinar(() => putComments(id, { comments }));
}

/** HLS のファイルを 1 つ置く。`path` は動画のフォルダからの相対（例 `master.m3u8`、`720p/seg_001.ts`） */
export async function uploadWebinarFile(
  bucket: R2Bucket,
  input: { webinarId: string; revision: string; path: string; file: File },
): Promise<{ key: string }> {
  const encoded = input.path.split('/').map(encodeURIComponent).join('/');
  return runWebinar(
    () =>
      uploadWebinarAsset(bucket, {
        webinarId: input.webinarId,
        revision: input.revision,
        rawRest: encoded,
        contentLength: String(input.file.size),
        readBody: () => input.file.arrayBuffer(),
      }),
    'アップロードできませんでした',
  );
}

export async function publishWebinarRevision(
  bucket: R2Bucket,
  input: { webinarId: string; revision: string; durationMinutes: number },
) {
  if (!Number.isFinite(input.durationMinutes) || input.durationMinutes < 1) {
    throw new HTTPException(400, { message: '動画の長さは 1 分以上にしてください。' });
  }
  return runWebinar(
    () =>
      promoteWebinarVideo(bucket, input.webinarId, {
        revision: input.revision,
        durationSeconds: Math.floor(input.durationMinutes * 60),
      }),
    '公開に切り替えられませんでした',
  );
}
