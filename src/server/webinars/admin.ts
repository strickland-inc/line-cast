// 管理 API（/api/webinars*）の処理。失敗は ApiError で投げ、middleware/02.api-errors.ts が
// `{ success: false, error }` に変える。エラーの文は line-harness-oss と同じ符号（`invalid_slug` など。既存の画面が読む）。
import { db, sql } from 'void/db';
import { ApiError } from '../http';
import {
  deleteWebinarRow,
  getWebinarById,
  getWebinarBySlug,
  insertWebinar,
  listComments,
  listCtas,
  replaceComments,
  replaceCtas,
  updateWebinarRow,
  type CtaInput,
  type WebinarCommentRow,
  type WebinarCtaRow,
  type WebinarRow,
  type WebinarWriteInput,
} from './repo';
import { parseScheduleRules } from './schedule';

export const WEBINAR_NOT_FOUND = 'Not found';
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
export const COMMENT_MAX = 500;
export const COMMENT_MIN_AT_SECONDS = -3600;
const MAX_CTAS = 20;

export function serializeWebinar(row: WebinarRow) {
  return {
    id: row.id,
    accountId: row.account_id,
    title: row.title,
    slug: row.slug,
    status: row.status,
    videoPrefix: row.video_prefix,
    durationSeconds: row.duration_seconds,
    schedule: parseScheduleRules(row.schedule_json),
    cta: parseJson(row.cta_json),
    tagOnAttend: row.tag_on_attend,
    tagOnCtaClick: row.tag_on_cta_click,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function parseJson(value: string | null): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

export function serializeComment(cm: WebinarCommentRow, withId: boolean) {
  const base = { atSeconds: cm.at_seconds, authorName: cm.author_name, body: cm.body };
  return withId ? { id: cm.id, ...base } : base;
}

export function serializeCta(ct: WebinarCtaRow) {
  return {
    id: ct.id,
    atSeconds: ct.at_seconds,
    kind: ct.kind,
    title: ct.title,
    body: ct.body,
    buttonLabel: ct.button_label,
    autoOpen: Boolean(ct.auto_open),
    formId: ct.form_id,
    url: ct.url,
  };
}

export async function requireWebinar(id: string): Promise<WebinarRow> {
  const row = await getWebinarById(id);
  if (!row) throw new ApiError(404, WEBINAR_NOT_FOUND);
  return row;
}

type Body = Record<string, unknown>;
const isString = (v: unknown): v is string => typeof v === 'string';

/** body を作成・更新の入力にする。不正なら 400 */
function validateWebinarBody(body: Body, requireCore: boolean): WebinarWriteInput {
  const title = body.title;
  const slug = body.slug;
  if (requireCore) {
    if (!isString(title) || !title.trim()) throw new ApiError(400, 'title_required');
    if (!isString(slug) || !SLUG_RE.test(slug)) throw new ApiError(400, 'invalid_slug');
  } else {
    if (title !== undefined && (!isString(title) || !title.trim())) throw new ApiError(400, 'title_required');
    if (slug !== undefined && (!isString(slug) || !SLUG_RE.test(slug))) throw new ApiError(400, 'invalid_slug');
  }
  if (body.status !== undefined && !['draft', 'active', 'archived'].includes(body.status as string)) {
    throw new ApiError(400, 'invalid_status');
  }
  if (body.durationSeconds !== undefined) {
    const d = body.durationSeconds;
    if (typeof d !== 'number' || !Number.isFinite(d) || d < 0) throw new ApiError(400, 'invalid_duration');
  }
  let scheduleJson: string | undefined;
  if (body.schedule !== undefined) {
    if (!Array.isArray(body.schedule)) throw new ApiError(400, 'invalid_schedule');
    const parsed = parseScheduleRules(JSON.stringify(body.schedule));
    if (parsed.length !== body.schedule.length) throw new ApiError(400, 'invalid_schedule');
    scheduleJson = JSON.stringify(parsed);
  }
  let ctaJson: string | null | undefined;
  if (body.cta === null) {
    ctaJson = null;
  } else if (body.cta !== undefined) {
    const cta = (body.cta ?? {}) as Body;
    const label = cta.label;
    const url = cta.url;
    const showAt = cta.showAtSeconds;
    if (
      !isString(label) || !label.trim() ||
      !isString(url) || !url.trim() || !/^https?:\/\//.test(url) ||
      typeof showAt !== 'number' || !Number.isFinite(showAt) || showAt < 0
    ) {
      throw new ApiError(400, 'invalid_cta');
    }
    ctaJson = JSON.stringify({ label: label.trim(), url: url.trim(), showAtSeconds: showAt });
  }
  const input: WebinarWriteInput = {};
  if (body.accountId !== undefined) input.accountId = (body.accountId as string | null) ?? null;
  if (isString(title)) input.title = title.trim();
  if (isString(slug)) input.slug = slug;
  if (body.status !== undefined) input.status = body.status as string;
  if (body.videoPrefix !== undefined) {
    input.videoPrefix = isString(body.videoPrefix) ? body.videoPrefix.replace(/^\/+|\/+$/g, '') || null : null;
  }
  if (typeof body.durationSeconds === 'number') input.durationSeconds = Math.floor(body.durationSeconds);
  if (scheduleJson !== undefined) input.scheduleJson = scheduleJson;
  if (ctaJson !== undefined) input.ctaJson = ctaJson;
  if (body.tagOnAttend !== undefined) input.tagOnAttend = (body.tagOnAttend as string | null) ?? null;
  if (body.tagOnCtaClick !== undefined) input.tagOnCtaClick = (body.tagOnCtaClick as string | null) ?? null;
  return input;
}

export async function createWebinar(body: Body): Promise<WebinarRow> {
  const input = validateWebinarBody(body, true);
  if (await getWebinarBySlug(input.slug!)) throw new ApiError(409, 'slug_taken');
  return insertWebinar(input as WebinarWriteInput & { title: string; slug: string });
}

export async function updateWebinar(id: string, body: Body): Promise<WebinarRow> {
  const row = await requireWebinar(id);
  const input = validateWebinarBody(body, false);
  if (input.slug && input.slug !== row.slug && (await getWebinarBySlug(input.slug))) throw new ApiError(409, 'slug_taken');
  return (await updateWebinarRow(id, input))!;
}

export async function deleteWebinar(id: string): Promise<void> {
  await requireWebinar(id);
  await deleteWebinarRow(id);
}

/** 台本のコメントを丸ごと置き換える。1件でも不正なら何も書かない */
export async function putComments(id: string, body: Body): Promise<{ count: number }> {
  await requireWebinar(id);
  if (!Array.isArray(body.comments)) throw new ApiError(400, 'comments_required');
  const cleaned: Array<{ atSeconds: number; authorName: string; body: string }> = [];
  for (const raw of body.comments as Array<Body | null>) {
    const atSeconds = Math.floor(Number(raw?.atSeconds));
    const authorName = isString(raw?.authorName) ? raw.authorName.trim() : '';
    const text = isString(raw?.body) ? raw.body.trim() : '';
    // 負の atSeconds は開始前（待機ルーム）のコメント。-1 時間まで
    if (
      !Number.isFinite(atSeconds) || atSeconds < COMMENT_MIN_AT_SECONDS ||
      !authorName || authorName.length > 50 || !text || text.length > COMMENT_MAX
    ) {
      throw new ApiError(400, 'invalid_comment');
    }
    cleaned.push({ atSeconds, authorName, body: text });
  }
  return { count: await replaceComments(id, cleaned) };
}

/** CTA を丸ごと置き換える。form は実在して有効なフォーム、url は http(s) が要る */
export async function putCtas(id: string, body: Body): Promise<{ count: number }> {
  await requireWebinar(id);
  if (!Array.isArray(body.ctas)) throw new ApiError(400, 'ctas_required');
  if (body.ctas.length > MAX_CTAS) throw new ApiError(400, 'too_many_ctas');
  const cleaned: CtaInput[] = [];
  const formIds = new Set<string>();
  for (const raw of body.ctas as Array<Body | null>) {
    const atSeconds = Math.floor(Number(raw?.atSeconds));
    const kind = raw?.kind;
    const title = isString(raw?.title) ? raw.title.trim() : '';
    const text = isString(raw?.body) ? raw.body.trim() : '';
    const buttonLabel = isString(raw?.buttonLabel) ? raw.buttonLabel.trim() : '';
    const formId = isString(raw?.formId) && raw.formId ? raw.formId : null;
    const url = isString(raw?.url) && raw.url ? raw.url.trim() : null;
    if (
      !Number.isFinite(atSeconds) || atSeconds < 0 || (kind !== 'form' && kind !== 'url') ||
      !title || title.length > 100 || text.length > 300 || !buttonLabel || buttonLabel.length > 50
    ) {
      throw new ApiError(400, 'invalid_cta');
    }
    if (kind === 'form') {
      if (!formId) throw new ApiError(400, 'form_id_required');
      formIds.add(formId);
    } else if (!url || !/^https?:\/\//.test(url)) {
      throw new ApiError(400, 'invalid_url');
    }
    cleaned.push({
      atSeconds,
      kind,
      title,
      body: text || null,
      buttonLabel,
      autoOpen: Boolean(raw?.autoOpen),
      formId: kind === 'form' ? formId : null,
      url: kind === 'url' ? url : null,
    });
  }
  const forms = await Promise.all(
    [...formIds].map((fid) => db.get<{ id: string; is_active: number }>(sql`SELECT id, is_active FROM forms WHERE id = ${fid}`)),
  );
  if (forms.some((f) => !f)) throw new ApiError(400, 'form_not_found');
  if (forms.some((f) => f && !f.is_active)) throw new ApiError(400, 'form_inactive');
  return { count: await replaceCtas(id, cleaned) };
}

export async function getComments(id: string) {
  await requireWebinar(id);
  return (await listComments(id)).map((cm) => serializeComment(cm, true));
}

export async function getCtas(id: string) {
  await requireWebinar(id);
  return (await listCtas(id)).map(serializeCta);
}
