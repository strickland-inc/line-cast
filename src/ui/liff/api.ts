// LIFF の画面から Worker の公開 API を呼ぶ道具。LIFF は管理画面と違い loader を使えない
// （本人確認が LINE のトークンで、ブラウザの中でしか取れない）ので、ここだけはブラウザから fetch する。
import { UUID_STORAGE_KEY } from './params';
import type { LiffProfile } from './sdk';

/** 応答の共通の形（src/server/http.ts の ok()・fail()） */
export interface ApiEnvelope<T> {
  success: boolean;
  data?: T;
  error?: string;
}

/** 失敗した応答。status と、サーバーが返した error の文を持つ */
export class LiffApiError extends Error {
  readonly status: number;
  readonly body: unknown;
  constructor(status: number, message: string, body: unknown) {
    super(message);
    this.name = 'LiffApiError';
    this.status = status;
    this.body = body;
  }
}

/** JSON の本文を付けて呼ぶ（Content-Type を足すだけ） */
export function apiCall(path: string, options: RequestInit = {}): Promise<Response> {
  return fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
}

/** `?liffId=` を足す（予約・イベント・ウェビナーの API はアカウントを liffId で決める） */
export function withLiffId(path: string, liffId: string): string {
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}liffId=${encodeURIComponent(liffId)}`;
}

/** `Authorization: Bearer <ID トークン>` */
export function bearer(idToken: string): Record<string, string> {
  return { Authorization: `Bearer ${idToken}` };
}

/** 呼んで `{ success, data }` を開く。失敗（HTTP か success:false）は LiffApiError */
export async function requestJson<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await apiCall(path, options);
  const body: unknown = await res.json().catch(() => null);
  const envelope = (body && typeof body === 'object' ? body : {}) as ApiEnvelope<T>;
  if (!res.ok || envelope.success === false) {
    throw new LiffApiError(res.status, typeof envelope.error === 'string' ? envelope.error : `HTTP ${res.status}`, body);
  }
  return envelope.data as T;
}

export function getSavedUuid(): string | null {
  try {
    return localStorage.getItem(UUID_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function saveUuid(uuid: string): void {
  try {
    localStorage.setItem(UUID_STORAGE_KEY, uuid);
  } catch {
    // 保存できなくても止めない（プライベートブラウズなど）
  }
}

/** `POST /api/liff/link` の本文。画面ごとに送る項目が違う */
export interface LinkBody {
  idToken: string | null;
  displayName: string;
  existingUuid: string | null;
  ref?: string | null;
  ig?: string;
  iga?: string;
  igan?: string;
  crossAccountToken?: string;
}

/**
 * 友だちと users を結ぶ。返った userId を localStorage の `lh_uuid` に残す。
 * 初回は follow の webhook より先に来て 404 になることがあるので、失敗は投げずに null を返す
 */
export async function linkUser(body: LinkBody): Promise<string | null> {
  try {
    const res = await apiCall('/api/liff/link', { method: 'POST', body: JSON.stringify(body) });
    if (!res.ok) return null;
    const json = (await res.json()) as ApiEnvelope<{ userId?: string }>;
    const userId = json?.data?.userId;
    if (userId) saveUuid(userId);
    return userId ?? null;
  } catch {
    return null;
  }
}

/** 空の値を undefined にする */
export function orUndefined(value: string | null): string | undefined {
  return value || undefined;
}

/** `POST /api/affiliates/click`。投げっぱなし。コードがアフィリエイトでなければ 404 が返るが無視する */
export function trackAffiliateClick(ref: string): void {
  apiCall('/api/affiliates/click', {
    method: 'POST',
    body: JSON.stringify({ code: ref, url: window.location.href }),
  }).catch(() => {});
}

/** `POST /api/liff/send-form-link`。フォームの案内を LINE で送る。失敗しても画面は進める */
export async function sendFormLink(input: {
  profile: LiffProfile;
  formId: string;
  idToken: string | null;
  params: URLSearchParams;
}): Promise<void> {
  const q = (key: string) => input.params.get(key) || '';
  try {
    await apiCall('/api/liff/send-form-link', {
      method: 'POST',
      body: JSON.stringify({
        lineUserId: input.profile.userId,
        formId: input.formId,
        idToken: input.idToken || '',
        ref: q('ref'),
        gate: q('gate'),
        xh: q('xh'),
        ig: q('ig'),
        iga: q('iga'),
        igan: q('igan'),
      }),
    });
  } catch {
    // 送れなくても完了の画面は出す
  }
}

/** `GET /api/liff/config?liffId=`。bot の basicId（友だち追加とトークの URL に使う）。取れなければ空 */
export async function fetchBotBasicId(liffId: string): Promise<string> {
  try {
    const res = await fetch(`/api/liff/config?liffId=${encodeURIComponent(liffId)}`);
    const json = (await res.json()) as ApiEnvelope<{ botBasicId?: string }>;
    return json.success && json.data?.botBasicId ? json.data.botBasicId : '';
  } catch {
    return '';
  }
}
