// ウェビナーの表の読み書き。列名のまま（snake_case）の行で扱う。
// 時刻の列は JST の `…+09:00`（jstNow）、回の開始（session_start_at）は epoch 秒。
import { webinarComments, webinarCtas, webinarFunnelEvents, webinarUserComments, webinarViewers, webinars } from '@schema';
import { db, eq, sql } from 'void/db';
import { jstNow } from '../time';

export interface WebinarRow {
  id: string;
  account_id: string | null;
  title: string;
  slug: string;
  status: 'draft' | 'active' | 'archived';
  video_prefix: string | null;
  duration_seconds: number;
  schedule_json: string;
  cta_json: string | null;
  tag_on_attend: string | null;
  tag_on_cta_click: string | null;
  created_at: string;
  updated_at: string;
}

export interface WebinarCommentRow {
  id: string;
  webinar_id: string;
  at_seconds: number;
  author_name: string;
  body: string;
  created_at: string;
}

export interface WebinarCtaRow {
  id: string;
  webinar_id: string;
  at_seconds: number;
  kind: 'form' | 'url';
  title: string;
  body: string | null;
  button_label: string;
  auto_open: number;
  form_id: string | null;
  url: string | null;
}

export interface WebinarRegistrationRow {
  id: string;
  webinar_id: string;
  friend_id: string;
  session_start_at: number;
  notified_at: string | null;
  created_at: string;
}

export type WebinarFunnelEventType =
  | 'cta_impression'
  | 'cta_click'
  | 'form_open'
  | 'form_start'
  | 'field_complete'
  | 'submit_attempt'
  | 'submit_success'
  | 'submit_error';

export interface WebinarWriteInput {
  accountId?: string | null;
  title?: string;
  slug?: string;
  status?: string;
  videoPrefix?: string | null;
  durationSeconds?: number;
  scheduleJson?: string;
  ctaJson?: string | null;
  tagOnAttend?: string | null;
  tagOnCtaClick?: string | null;
}

export async function listWebinars(): Promise<WebinarRow[]> {
  return db.all<WebinarRow>(sql`SELECT * FROM webinars ORDER BY created_at DESC`);
}

export async function getWebinarById(id: string): Promise<WebinarRow | null> {
  return (await db.get<WebinarRow>(sql`SELECT * FROM webinars WHERE id = ${id}`)) ?? null;
}

export async function getWebinarBySlug(slug: string): Promise<WebinarRow | null> {
  return (await db.get<WebinarRow>(sql`SELECT * FROM webinars WHERE slug = ${slug}`)) ?? null;
}

export async function insertWebinar(input: WebinarWriteInput & { title: string; slug: string }): Promise<WebinarRow> {
  const id = crypto.randomUUID();
  const now = jstNow();
  await db.run(sql`
    INSERT INTO webinars (id, account_id, title, slug, status, video_prefix, duration_seconds, schedule_json,
                          cta_json, tag_on_attend, tag_on_cta_click, created_at, updated_at)
    VALUES (${id}, ${input.accountId ?? null}, ${input.title}, ${input.slug}, ${input.status ?? 'draft'},
            ${input.videoPrefix ?? null}, ${input.durationSeconds ?? 0}, ${input.scheduleJson ?? '[]'},
            ${input.ctaJson ?? null}, ${input.tagOnAttend ?? null}, ${input.tagOnCtaClick ?? null}, ${now}, ${now})`);
  return (await getWebinarById(id))!;
}

/** 渡した項目だけを変える。無ければ null */
export async function updateWebinarRow(id: string, patch: WebinarWriteInput): Promise<WebinarRow | null> {
  const row = await getWebinarById(id);
  if (!row) return null;
  const pick = <T,>(value: T | undefined, current: T): T => (value !== undefined ? value : current);
  await db.run(sql`
    UPDATE webinars SET
      account_id = ${pick(patch.accountId, row.account_id)},
      title = ${pick(patch.title, row.title)},
      slug = ${pick(patch.slug, row.slug)},
      status = ${pick(patch.status, row.status)},
      video_prefix = ${pick(patch.videoPrefix, row.video_prefix)},
      duration_seconds = ${pick(patch.durationSeconds, row.duration_seconds)},
      schedule_json = ${pick(patch.scheduleJson, row.schedule_json)},
      cta_json = ${pick(patch.ctaJson, row.cta_json)},
      tag_on_attend = ${pick(patch.tagOnAttend, row.tag_on_attend)},
      tag_on_cta_click = ${pick(patch.tagOnCtaClick, row.tag_on_cta_click)},
      updated_at = ${jstNow()}
    WHERE id = ${id}`);
  return getWebinarById(id);
}

/**
 * 消す。子の表（視聴者コメント、ファネル、視聴、台本、CTA）を明示で消してから本体を消す。
 * 残りの子（予約、選択画面、追客の設定と記録）は ON DELETE CASCADE で消える。R2 の動画は消さない。
 */
export async function deleteWebinarRow(id: string): Promise<void> {
  await db.batch([
    db.delete(webinarUserComments).where(eq(webinarUserComments.webinarId, id)),
    db.delete(webinarFunnelEvents).where(eq(webinarFunnelEvents.webinarId, id)),
    db.delete(webinarViewers).where(eq(webinarViewers.webinarId, id)),
    db.delete(webinarComments).where(eq(webinarComments.webinarId, id)),
    db.delete(webinarCtas).where(eq(webinarCtas.webinarId, id)),
    db.delete(webinars).where(eq(webinars.id, id)),
  ]);
}

export async function listComments(webinarId: string): Promise<WebinarCommentRow[]> {
  return db.all<WebinarCommentRow>(sql`SELECT * FROM webinar_comments WHERE webinar_id = ${webinarId} ORDER BY at_seconds ASC`);
}

export async function replaceComments(
  webinarId: string,
  comments: Array<{ atSeconds: number; authorName: string; body: string }>,
): Promise<number> {
  const now = jstNow();
  await db.batch([
    db.delete(webinarComments).where(eq(webinarComments.webinarId, webinarId)),
    ...comments.map((cm) =>
      db.insert(webinarComments).values({
        id: crypto.randomUUID(),
        webinarId,
        atSeconds: cm.atSeconds,
        authorName: cm.authorName,
        body: cm.body,
        createdAt: now,
      }),
    ),
  ]);
  return comments.length;
}

export async function listCtas(webinarId: string): Promise<WebinarCtaRow[]> {
  return db.all<WebinarCtaRow>(sql`SELECT * FROM webinar_ctas WHERE webinar_id = ${webinarId} ORDER BY at_seconds ASC`);
}

export interface CtaInput {
  atSeconds: number;
  kind: 'form' | 'url';
  title: string;
  body: string | null;
  buttonLabel: string;
  autoOpen: boolean;
  formId: string | null;
  url: string | null;
}

export async function replaceCtas(webinarId: string, ctas: CtaInput[]): Promise<number> {
  const now = jstNow();
  await db.batch([
    db.delete(webinarCtas).where(eq(webinarCtas.webinarId, webinarId)),
    ...ctas.map((cta) =>
      db.insert(webinarCtas).values({
        id: crypto.randomUUID(),
        webinarId,
        atSeconds: cta.atSeconds,
        kind: cta.kind,
        title: cta.title,
        body: cta.body,
        buttonLabel: cta.buttonLabel,
        autoOpen: cta.autoOpen ? 1 : 0,
        formId: cta.formId,
        url: cta.url,
        createdAt: now,
        updatedAt: now,
      }),
    ),
  ]);
  return ctas.length;
}

// ─── 視聴・コメント・ファネル ─────────────────────────────────────────────

export async function upsertViewer(webinarId: string, friendId: string, sessionStartAt: number): Promise<void> {
  await db.run(sql`
    INSERT OR IGNORE INTO webinar_viewers (id, webinar_id, friend_id, session_start_at, joined_at, last_position_seconds)
    VALUES (${crypto.randomUUID()}, ${webinarId}, ${friendId}, ${sessionStartAt}, ${jstNow()}, 0)`);
}

export async function updateViewerPosition(webinarId: string, friendId: string, sessionStartAt: number, position: number): Promise<void> {
  await db.run(sql`
    UPDATE webinar_viewers SET last_position_seconds = MAX(last_position_seconds, ${position})
     WHERE webinar_id = ${webinarId} AND friend_id = ${friendId} AND session_start_at = ${sessionStartAt}`);
}

export async function recordCtaClick(webinarId: string, friendId: string, sessionStartAt: number): Promise<void> {
  await db.run(sql`
    UPDATE webinar_viewers SET cta_clicked_at = COALESCE(cta_clicked_at, ${jstNow()})
     WHERE webinar_id = ${webinarId} AND friend_id = ${friendId} AND session_start_at = ${sessionStartAt}`);
}

/** 同じ友だち・回・段階（と CTA、フォーム、項目）は一意の索引で1件にまとまる */
export async function recordFunnelEvent(input: {
  webinarId: string;
  friendId: string;
  sessionStartAt: number;
  eventType: WebinarFunnelEventType;
  ctaId?: string;
  formId?: string;
  fieldName?: string;
}): Promise<void> {
  await db.run(sql`
    INSERT OR IGNORE INTO webinar_funnel_events
      (id, webinar_id, friend_id, session_start_at, event_type, cta_id, form_id, field_name, created_at)
    VALUES (${crypto.randomUUID()}, ${input.webinarId}, ${input.friendId}, ${input.sessionStartAt}, ${input.eventType},
            ${input.ctaId ?? ''}, ${input.formId ?? ''}, ${input.fieldName ?? ''}, ${jstNow()})`);
}

export async function countUserComments(webinarId: string, friendId: string, sessionStartAt: number): Promise<number> {
  const row = await db.get<{ n: number }>(sql`
    SELECT COUNT(*) AS n FROM webinar_user_comments
     WHERE webinar_id = ${webinarId} AND friend_id = ${friendId} AND session_start_at = ${sessionStartAt}`);
  return row?.n ?? 0;
}

export async function insertUserComment(input: {
  webinarId: string;
  friendId: string;
  sessionStartAt: number;
  atSeconds: number;
  body: string;
}): Promise<void> {
  await db.run(sql`
    INSERT INTO webinar_user_comments (id, webinar_id, friend_id, session_start_at, at_seconds, body, created_at)
    VALUES (${crypto.randomUUID()}, ${input.webinarId}, ${input.friendId}, ${input.sessionStartAt}, ${input.atSeconds}, ${input.body}, ${jstNow()})`);
}

/** 管理画面の視聴者コメント（新しい順、200 件まで） */
export async function listUserComments(webinarId: string, limit = 200): Promise<Array<Record<string, unknown>>> {
  return db.all(sql`
    SELECT wuc.*, f.display_name AS friend_name, f.picture_url
      FROM webinar_user_comments wuc
      LEFT JOIN friends f ON f.id = wuc.friend_id
     WHERE wuc.webinar_id = ${webinarId}
     ORDER BY wuc.created_at DESC, wuc.id DESC LIMIT ${limit}`);
}

// ─── 予約 ───────────────────────────────────────────────────────────────

/** 予約する。新しく入ったときだけ true（受付確認を二重に送らないため） */
export async function insertRegistration(webinarId: string, friendId: string, sessionStartAt: number): Promise<boolean> {
  const result = await db.run(sql`
    INSERT OR IGNORE INTO webinar_registrations (id, webinar_id, friend_id, session_start_at, notified_at, created_at)
    VALUES (${crypto.randomUUID()}, ${webinarId}, ${friendId}, ${sessionStartAt}, NULL, ${jstNow()})`);
  return (result.meta?.changes ?? 0) > 0;
}

export async function getRegistration(webinarId: string, friendId: string, sessionStartAt: number): Promise<WebinarRegistrationRow | null> {
  return (
    (await db.get<WebinarRegistrationRow>(sql`
      SELECT * FROM webinar_registrations
       WHERE webinar_id = ${webinarId} AND friend_id = ${friendId} AND session_start_at = ${sessionStartAt}`)) ?? null
  );
}

/** これから始まる予約のうち直近の1件 */
export async function getUpcomingRegistration(webinarId: string, friendId: string, now: number): Promise<WebinarRegistrationRow | null> {
  return (
    (await db.get<WebinarRegistrationRow>(sql`
      SELECT * FROM webinar_registrations
       WHERE webinar_id = ${webinarId} AND friend_id = ${friendId} AND session_start_at > ${now}
       ORDER BY session_start_at ASC LIMIT 1`)) ?? null
  );
}

/** 予約メニューを初めて見せた時刻（追客の起点）。何度開いても最初の1件のまま */
export async function recordPickerOpen(webinarId: string, friendId: string): Promise<void> {
  await db.run(sql`
    INSERT OR IGNORE INTO webinar_picker_opens (id, webinar_id, friend_id, opened_at)
    VALUES (${crypto.randomUUID()}, ${webinarId}, ${friendId}, ${jstNow()})`);
}
