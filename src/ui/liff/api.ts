import { UUID_STORAGE_KEY } from './params';
import type { LiffProfile } from './sdk';

export interface ApiEnvelope<T> {
  success: boolean;
  data?: T;
  error?: string;
}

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

export function apiCall(path: string, options: RequestInit = {}): Promise<Response> {
  return fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
}

export function withLiffId(path: string, liffId: string): string {
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}liffId=${encodeURIComponent(liffId)}`;
}

export function bearer(idToken: string): Record<string, string> {
  return { Authorization: `Bearer ${idToken}` };
}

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
  }
}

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

export function orUndefined(value: string | null): string | undefined {
  return value || undefined;
}

export function trackAffiliateClick(ref: string): void {
  apiCall('/api/affiliates/click', {
    method: 'POST',
    body: JSON.stringify({ code: ref, url: window.location.href }),
  }).catch(() => {});
}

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
  }
}

export async function fetchBotBasicId(liffId: string): Promise<string> {
  try {
    const res = await fetch(`/api/liff/config?liffId=${encodeURIComponent(liffId)}`);
    const json = (await res.json()) as ApiEnvelope<{ botBasicId?: string }>;
    return json.success && json.data?.botBasicId ? json.data.botBasicId : '';
  } catch {
    return '';
  }
}
