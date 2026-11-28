// ウェビナーの API の呼び方。`/api/liff/webinars/*` は Bearer の ID トークンと `?liffId=` を付け、
// 応答を `{success}` で包まない。consultation の2本だけ `{ok, data}`。
// `/api/forms/*` は`?liffId=` を付けない。
import { apiCall, bearer, LiffApiError, requestJson, withLiffId } from '../api';
import type { LiffPageContext } from '../session';
import type { BookedConsultation, ConsultationAvailability, FormDef, FunnelEventType, WebinarState } from './types';

export function webinarPath(slug: string, suffix = ''): string {
  return `/api/liff/webinars/${encodeURIComponent(slug)}${suffix}`;
}

async function call<T>(ctx: LiffPageContext, path: string, init: RequestInit = {}): Promise<T> {
  const res = await apiCall(withLiffId(path, ctx.liffId), {
    ...init,
    headers: { ...bearer(ctx.idToken), ...init.headers },
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const error = body && typeof body === 'object' && 'error' in body ? String((body as { error: unknown }).error) : `HTTP ${res.status}`;
    throw new LiffApiError(res.status, error, body);
  }
  return body as T;
}

function post<T>(ctx: LiffPageContext, path: string, body: unknown): Promise<T> {
  return call<T>(ctx, path, { method: 'POST', body: JSON.stringify(body) });
}

export function fetchState(ctx: LiffPageContext, slug: string, admissionSession: string | null): Promise<WebinarState> {
  const query = admissionSession ? `?sessionStartAt=${encodeURIComponent(admissionSession)}` : '';
  return call<WebinarState>(ctx, webinarPath(slug, query));
}

export function registerSession(ctx: LiffPageContext, slug: string, sessionStartAt: number): Promise<unknown> {
  return post(ctx, webinarPath(slug, '/register'), { sessionStartAt });
}

/** 投げっぱなしの呼び出し。失敗は握りつぶす（視聴を止めない） */
export function sendHeartbeat(ctx: LiffPageContext, slug: string, sessionStartAt: number, positionSeconds: number): void {
  post(ctx, webinarPath(slug, '/heartbeat'), { sessionStartAt, positionSeconds }).catch(() => undefined);
}

export function sendComment(ctx: LiffPageContext, slug: string, body: { sessionStartAt: number; atSeconds: number; body: string }): Promise<unknown> {
  return post(ctx, webinarPath(slug, '/comments'), body);
}

export function sendCtaClick(ctx: LiffPageContext, slug: string, sessionStartAt: number, ctaId?: string): void {
  post(ctx, webinarPath(slug, '/cta-click'), ctaId === undefined ? { sessionStartAt } : { sessionStartAt, ctaId }).catch(() => undefined);
}

export interface FunnelPayload {
  sessionStartAt: number;
  eventType: FunnelEventType;
  ctaId: string;
  formId: string | null;
  fieldName: string;
}

export function sendFunnelEvent(ctx: LiffPageContext, slug: string, payload: FunnelPayload): void {
  post(ctx, webinarPath(slug, '/funnel-event'), payload).catch(() => undefined);
}

interface OkEnvelope<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

export async function fetchConsultationSlots(ctx: LiffPageContext, slug: string): Promise<ConsultationAvailability> {
  const res = await call<OkEnvelope<ConsultationAvailability>>(ctx, webinarPath(slug, '/consultation-slots'));
  if (!res.ok || !res.data) throw new LiffApiError(200, res.error ?? 'consultation_slots_failed', res);
  return res.data;
}

export async function bookConsultation(ctx: LiffPageContext, slug: string, startsAt: string): Promise<BookedConsultation> {
  const res = await post<OkEnvelope<BookedConsultation>>(ctx, webinarPath(slug, '/consultation-book'), { startsAt });
  if (!res.ok || !res.data) throw new LiffApiError(200, res.error ?? 'consultation_book_failed', res);
  return res.data;
}

export function fetchForm(formId: string): Promise<FormDef> {
  return requestJson<FormDef>(`/api/forms/${encodeURIComponent(formId)}`);
}

/** 開封の記録。帰属は Authorization の ID トークンで決まる。投げっぱなし */
export function sendFormOpened(ctx: LiffPageContext, formId: string): void {
  apiCall(`/api/forms/${encodeURIComponent(formId)}/opened`, {
    method: 'POST',
    headers: bearer(ctx.idToken),
    body: JSON.stringify({}),
  }).catch(() => undefined);
}

export function submitForm(ctx: LiffPageContext, formId: string, data: Record<string, string | string[]>): Promise<unknown> {
  return requestJson(`/api/forms/${encodeURIComponent(formId)}/submit`, {
    method: 'POST',
    headers: bearer(ctx.idToken),
    body: JSON.stringify({ data }),
  });
}
