// LIFF の視聴画面の API（/api/liff/webinars/:slug*）。応答は封筒で包まない素の JSON。
// 本人確認は `Authorization: Bearer <ID トークン>`（verifyLiffCaller の narrow）。401 を存在の確認より先に返す。
// 友だちはウェビナーのアカウントの行を使う（同じプロバイダーの別アカウントの行に吸われないように）。
import type { Context } from 'hono';
import { env } from 'void/env';
import { friendInAccount, verifyLiffCaller, type FriendRow } from '../booking/liff-auth';
import { attachTagAndFireSideEffects } from '../tags';
import { COMMENT_MAX, COMMENT_MIN_AT_SECONDS, parseJson, serializeComment, serializeCta } from './admin';
import { bookConsultation, getConsultationAvailability, WebinarConsultationError } from './consultation';
import { awardWebinarCtaMileage, awardWebinarPositionMileage } from './mileage';
import { sendRegistrationConfirmation } from './notify';
import {
  countUserComments,
  getRegistration,
  getUpcomingRegistration,
  getWebinarBySlug,
  insertRegistration,
  insertUserComment,
  listComments,
  listCtas,
  recordCtaClick,
  recordFunnelEvent,
  recordPickerOpen,
  updateViewerPosition,
  upsertViewer,
  type WebinarFunnelEventType,
  type WebinarRow,
} from './repo';
import { nowEpoch, parseScheduleRules, resolveSession, upcomingSessions } from './schedule';
import { signWebinarToken } from './token';

const SESSION_COMMENT_LIMIT = 60;
const TOKEN_GRACE_SECONDS = 3600;
/** 開始からこの秒数までは、今の回も予約して途中から入れる（未予約の人に再生トークンは出さない） */
const CURRENT_SESSION_JOIN_GRACE_SECONDS = 5 * 60;
/** 開始前の待機ルームを開く秒数 */
const WAITING_ROOM_SECONDS = 600;
const UPCOMING_LIMIT = 48;
const FUNNEL_EVENT_TYPES = new Set(['cta_impression', 'form_open', 'form_start', 'field_complete', 'submit_attempt', 'submit_success', 'submit_error']);

export interface WebinarCaller {
  webinar: WebinarRow;
  friend: FriendRow;
}

export interface LiffRequest {
  caller: WebinarCaller;
  body: Record<string, unknown>;
  query: (name: string) => string | undefined;
  /** waitUntil に渡す（応答を待たせない後処理） */
  defer: (task: Promise<unknown>) => void;
}

type Result = { status: number; body: unknown };
const reply = (body: unknown, status = 200): Result => ({ status, body });

/** 本人確認 → active なウェビナー → そのアカウントの友だち。失敗は応答の形で返す */
export async function resolveWebinarCaller(authHeader: string | undefined, slug: string): Promise<WebinarCaller | Result> {
  const lineUserId = await verifyLiffCaller(authHeader, 'narrow');
  if (!lineUserId) return reply({ error: 'unauthorized' }, 401);
  const webinar = await getWebinarBySlug(slug);
  if (!webinar || webinar.status !== 'active') return reply({ error: 'not_found' }, 404);
  const friend = webinar.account_id ? await friendInAccount(lineUserId, webinar.account_id) : null;
  if (!friend) return reply({ error: 'friend_not_found' }, 403);
  return { webinar, friend };
}

/**
 * ルートの共通の入口。本人確認、本文の読み取り、例外の 500 `{error:'internal_error'}`。
 * consultation の2本は失敗の形が `{ok:false,error}` なので `okEnvelope` を渡す。
 */
export async function handleLiff(
  c: Context,
  handler: (req: LiffRequest) => Promise<Result>,
  options: { okEnvelope?: boolean } = {},
): Promise<Response> {
  try {
    const caller = await resolveWebinarCaller(c.req.header('Authorization'), c.req.param('slug') ?? '');
    if ('status' in caller) return c.json(caller.body as object, caller.status as 401);
    let body: Record<string, unknown> = {};
    if (c.req.method !== 'GET') {
      const parsed = (await c.req.json().catch(() => ({}))) as unknown;
      body = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    }
    const result = await handler({
      caller,
      body,
      query: (name) => c.req.query(name),
      defer: (task) => {
        const safe = task.catch((error) => console.error('[webinar] background task failed', error));
        try {
          c.executionCtx.waitUntil(safe);
        } catch {
          void safe;
        }
      },
    });
    return c.json(result.body as object, result.status as 200);
  } catch (error) {
    if (error instanceof WebinarConsultationError) return c.json({ ok: false, error: error.code }, error.status);
    console.error(`[webinar] ${c.req.method} ${c.req.path} failed`, error);
    return c.json(options.okEnvelope ? { ok: false, error: 'internal_error' } : { error: 'internal_error' }, 500);
  }
}

function tagInBackground(req: LiffRequest, tagId: string | null): void {
  if (!tagId) return;
  // push の文脈は渡さない（その場では送らない）
  req.defer(attachTagAndFireSideEffects(req.caller.friend.id, tagId));
}

async function playbackPayload(webinar: WebinarRow, sessionStartAt: number, exp: number) {
  const token = await signWebinarToken(env.LINE_CHANNEL_SECRET, webinar.slug, exp);
  const [comments, ctas] = await Promise.all([listComments(webinar.id), listCtas(webinar.id)]);
  return {
    playlistUrl: `/webinar-assets/${token}/${webinar.slug}/master.m3u8`,
    cta: parseJson(webinar.cta_json),
    comments: comments.map((cm) => serializeComment(cm, false)),
    ctas: ctas.map(serializeCta),
    sessionStartAt,
  };
}

/** GET /api/liff/webinars/:slug。見逃し再生・待機ルーム・予約メニュー・ライブの4つの形 */
export async function getViewerState(req: LiffRequest): Promise<Result> {
  const { webinar, friend } = req.caller;
  const now = nowEpoch();
  const rules = parseScheduleRules(webinar.schedule_json);
  const session = resolveSession(rules, webinar.duration_seconds, now);

  // 予約のあとに送る専用リンクは sessionStartAt を持つ。その回の本人の予約があるときだけ使う
  const raw = req.query('sessionStartAt');
  const requested = raw === undefined ? null : Number(raw);
  const admission =
    requested !== null && Number.isInteger(requested) && requested > 0 ? await getRegistration(webinar.id, friend.id, requested) : null;

  // (a) 見逃し再生: 予約済みの回が終わっていれば、先頭から再生する
  if (admission && requested !== null && now >= requested + webinar.duration_seconds) {
    await upsertViewer(webinar.id, friend.id, requested);
    tagInBackground(req, webinar.tag_on_attend);
    const playback = await playbackPayload(webinar, requested, now + webinar.duration_seconds + TOKEN_GRACE_SECONDS);
    return reply({
      live: true,
      replay: true,
      title: webinar.title,
      durationSeconds: webinar.duration_seconds,
      sessionStartAt: requested,
      offsetSeconds: 0,
      upcoming: upcomingSessions(rules, webinar.duration_seconds, now, UPCOMING_LIMIT),
      registeredSessionAt: null,
      registeredForThisSession: true,
      playlistUrl: playback.playlistUrl,
      cta: playback.cta,
      comments: playback.comments,
      ctas: playback.ctas,
    });
  }

  if (!session.live) {
    const reg = await getUpcomingRegistration(webinar.id, friend.id, now);
    const next = session.nextSessionAt;
    // (b) 待機ルーム: 次の回を予約していて、開始 10 分前を過ぎた
    if (next !== null && next - now <= WAITING_ROOM_SECONDS && reg?.session_start_at === next) {
      const comments = await listComments(webinar.id);
      return reply({
        live: false,
        waiting: true,
        title: webinar.title,
        nextSessionAt: next,
        offsetSeconds: now - next,
        comments: comments.map((cm) => serializeComment(cm, false)),
      });
    }
    // (c) 予約メニュー
    const upcoming = upcomingSessions(rules, webinar.duration_seconds, now, UPCOMING_LIMIT);
    if (!reg && upcoming.length > 0) await recordPickerOpen(webinar.id, friend.id);
    return reply({ live: false, title: webinar.title, nextSessionAt: next, upcoming, registeredSessionAt: reg?.session_start_at ?? null });
  }

  const [currentReg, liveReg] = await Promise.all([
    getRegistration(webinar.id, friend.id, session.sessionStartAt!),
    getUpcomingRegistration(webinar.id, friend.id, now),
  ]);
  const withinGrace = (session.offsetSeconds ?? Infinity) <= CURRENT_SESSION_JOIN_GRACE_SECONDS;
  const liveUpcoming = upcomingSessions(rules, webinar.duration_seconds, now, UPCOMING_LIMIT);

  // (d) ライブ中で今の回を予約していない: 再生トークンを出さず、予約メニュー（開始 5 分以内なら今の回も）
  if (!currentReg) {
    const bookable = withinGrace ? [session.sessionStartAt!, ...liveUpcoming].slice(0, UPCOMING_LIMIT) : liveUpcoming;
    if (!liveReg && bookable.length > 0) await recordPickerOpen(webinar.id, friend.id);
    return reply({
      live: false,
      title: webinar.title,
      nextSessionAt: bookable[0] ?? session.nextSessionAt,
      upcoming: bookable,
      registeredSessionAt: liveReg?.session_start_at ?? null,
    });
  }

  // (e) ライブ
  await upsertViewer(webinar.id, friend.id, session.sessionStartAt!);
  tagInBackground(req, webinar.tag_on_attend);
  const playback = await playbackPayload(
    webinar,
    session.sessionStartAt!,
    session.sessionStartAt! + webinar.duration_seconds + TOKEN_GRACE_SECONDS,
  );
  return reply({
    live: true,
    title: webinar.title,
    durationSeconds: webinar.duration_seconds,
    sessionStartAt: session.sessionStartAt,
    offsetSeconds: session.offsetSeconds,
    upcoming: liveUpcoming,
    registeredSessionAt: liveReg?.session_start_at ?? null,
    registeredForThisSession: true,
    playlistUrl: playback.playlistUrl,
    cta: playback.cta,
    comments: playback.comments,
    ctas: playback.ctas,
  });
}

/** POST …/heartbeat。sessionStartAt が本当の回かは確かめない */
export async function heartbeat(req: LiffRequest): Promise<Result> {
  const { webinar, friend } = req.caller;
  const sessionStartAt = Number(req.body.sessionStartAt);
  const position = Math.floor(Number(req.body.positionSeconds));
  if (!Number.isFinite(sessionStartAt) || !Number.isFinite(position) || position < 0 || position > webinar.duration_seconds + 60) {
    return reply({ error: 'invalid_body' }, 422);
  }
  await updateViewerPosition(webinar.id, friend.id, sessionStartAt, position);
  req.defer(
    awardWebinarPositionMileage({
      webinarId: webinar.id,
      friendId: friend.id,
      sessionStartAt,
      positionSeconds: position,
      durationSeconds: webinar.duration_seconds,
    }),
  );
  return reply({ ok: true });
}

/** POST …/comments。今の回（ライブ中）か、待機ルームの次の回にだけ。1人1回 60 件まで */
export async function postComment(req: LiffRequest): Promise<Result> {
  const { webinar, friend } = req.caller;
  const sessionStartAt = Number(req.body.sessionStartAt);
  const atSeconds = Math.floor(Number(req.body.atSeconds));
  const text = typeof req.body.body === 'string' ? req.body.body.trim() : '';
  if (!Number.isFinite(sessionStartAt) || !Number.isFinite(atSeconds) || atSeconds < COMMENT_MIN_AT_SECONDS || !text || text.length > COMMENT_MAX) {
    return reply({ error: 'invalid_body' }, 422);
  }
  // 申告の sessionStartAt を信じず、サーバーで今の回を計算し直す
  const now = nowEpoch();
  const session = resolveSession(parseScheduleRules(webinar.schedule_json), webinar.duration_seconds, now);
  if (session.live) {
    if (sessionStartAt !== session.sessionStartAt) return reply({ error: 'not_live' }, 409);
  } else {
    const next = session.nextSessionAt;
    if (next === null || next - now > WAITING_ROOM_SECONDS || sessionStartAt !== next) return reply({ error: 'not_live' }, 409);
  }
  if ((await countUserComments(webinar.id, friend.id, sessionStartAt)) >= SESSION_COMMENT_LIMIT) {
    return reply({ error: 'too_many_comments' }, 429);
  }
  await insertUserComment({ webinarId: webinar.id, friendId: friend.id, sessionStartAt, atSeconds, body: text });
  return reply({ ok: true });
}

/** POST …/register。スケジュール上の未来の回か、開始 5 分以内の今の回だけ。新しく入ったときだけ受付確認を送る */
export async function register(req: LiffRequest): Promise<Result> {
  const { webinar, friend } = req.caller;
  const sessionStartAt = Number(req.body.sessionStartAt);
  const rules = parseScheduleRules(webinar.schedule_json);
  const now = nowEpoch();
  const session = resolveSession(rules, webinar.duration_seconds, now);
  const upcoming = upcomingSessions(rules, webinar.duration_seconds, now, UPCOMING_LIMIT);
  const currentBookable =
    session.live && session.sessionStartAt === sessionStartAt && (session.offsetSeconds ?? Infinity) <= CURRENT_SESSION_JOIN_GRACE_SECONDS;
  if (!Number.isFinite(sessionStartAt) || (!currentBookable && !upcoming.includes(sessionStartAt))) {
    return reply({ error: 'invalid_session' }, 400);
  }
  const created = await insertRegistration(webinar.id, friend.id, sessionStartAt);
  if (created) req.defer(sendRegistrationConfirmation(webinar, friend.id, sessionStartAt));
  return reply({ ok: true, sessionStartAt, created });
}

/** POST …/cta-click。予約しているかは確かめない */
export async function ctaClick(req: LiffRequest): Promise<Result> {
  const { webinar, friend } = req.caller;
  const sessionStartAt = Number(req.body.sessionStartAt);
  const ctaId = typeof req.body.ctaId === 'string' ? req.body.ctaId.slice(0, 128) : '';
  if (!Number.isFinite(sessionStartAt)) return reply({ error: 'invalid_body' }, 422);
  if (ctaId && !(await listCtas(webinar.id)).some((cta) => cta.id === ctaId)) return reply({ error: 'invalid_cta' }, 422);
  await recordCtaClick(webinar.id, friend.id, sessionStartAt);
  await recordFunnelEvent({ webinarId: webinar.id, friendId: friend.id, sessionStartAt, eventType: 'cta_click', ctaId });
  req.defer(awardWebinarCtaMileage({ webinarId: webinar.id, friendId: friend.id, sessionStartAt, ctaId }));
  tagInBackground(req, webinar.tag_on_cta_click);
  return reply({ ok: true });
}

/** POST …/funnel-event。予約した回だけ */
export async function funnelEvent(req: LiffRequest): Promise<Result> {
  const { webinar, friend } = req.caller;
  const b = req.body;
  const sessionStartAt = Number(b.sessionStartAt);
  const eventType = typeof b.eventType === 'string' ? b.eventType : '';
  const ctaId = typeof b.ctaId === 'string' ? b.ctaId.slice(0, 128) : '';
  const formId = typeof b.formId === 'string' ? b.formId.slice(0, 128) : '';
  const fieldName = typeof b.fieldName === 'string' ? b.fieldName.slice(0, 64) : '';
  if (!Number.isInteger(sessionStartAt) || !FUNNEL_EVENT_TYPES.has(eventType)) return reply({ error: 'invalid_body' }, 422);
  if (fieldName && !/^[A-Za-z0-9_]+$/.test(fieldName)) return reply({ error: 'invalid_field_name' }, 422);
  if (!(await getRegistration(webinar.id, friend.id, sessionStartAt))) return reply({ error: 'not_registered' }, 409);
  const ctas = await listCtas(webinar.id);
  if (ctaId && !ctas.some((cta) => cta.id === ctaId)) return reply({ error: 'invalid_cta' }, 422);
  if (formId && !ctas.some((cta) => cta.form_id === formId)) return reply({ error: 'invalid_form' }, 422);
  await recordFunnelEvent({
    webinarId: webinar.id,
    friendId: friend.id,
    sessionStartAt,
    eventType: eventType as WebinarFunnelEventType,
    ctaId,
    formId,
    fieldName,
  });
  return reply({ ok: true });
}

export async function consultationSlots(req: LiffRequest): Promise<Result> {
  const { webinar, friend } = req.caller;
  const data = await getConsultationAvailability({ webinarId: webinar.id, accountId: webinar.account_id, friendId: friend.id, now: new Date() });
  return reply({ ok: true, data });
}

export async function consultationBook(req: LiffRequest): Promise<Result> {
  const { webinar, friend } = req.caller;
  if (typeof req.body.startsAt !== 'string') return reply({ ok: false, error: 'invalid_starts_at' }, 422);
  const data = await bookConsultation({
    webinarId: webinar.id,
    webinarTitle: webinar.title,
    accountId: webinar.account_id,
    friendId: friend.id,
    startsAt: req.body.startsAt,
    now: new Date(),
  });
  return reply({ ok: true, data }, data.created ? 201 : 200);
}
