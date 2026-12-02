export type LiffPage = 'link' | 'book' | 'salon-book' | 'event' | 'event-me' | 'webinar' | 'affiliate' | 'form';

const KNOWN_PAGES: ReadonlySet<string> = new Set(['book', 'salon-book', 'event', 'event-me', 'webinar', 'affiliate', 'form']);

export function resolvePage(pathname: string, search: URLSearchParams): LiffPage {
  if (pathname.replace(/^\/+/, '') === 'book') return 'book';
  const page = search.get('page');
  return page && KNOWN_PAGES.has(page) ? (page as LiffPage) : 'link';
}

export function liffIdFromUrl(value: string | null | undefined): string {
  if (!value) return '';
  return value.trim().replace(/^https:\/\/liff\.line\.me\//, '').split(/[/?#]/)[0] ?? '';
}

export function detectLiffId(search: URLSearchParams, fallback: string): string {
  return search.get('liffId') || fallback;
}

export function safeRedirectTarget(raw: string | null | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return null;
  }
  if (/^[/\\][/\\]/.test(value)) return null;
  if (value.startsWith('/')) return value;
  try {
    return ['javascript:', 'data:', 'vbscript:', 'file:'].includes(new URL(value).protocol.toLowerCase()) ? null : value;
  } catch {
    return null;
  }
}

export function redirectWithIdToken(target: string, idToken: string, origin: string): string {
  let url: URL;
  try {
    url = new URL(target, origin);
  } catch {
    return target;
  }
  if (url.origin !== origin || !url.pathname.startsWith('/t/')) return target;
  const sep = target.includes('?') ? '&' : '?';
  return `${target}${sep}lt=${encodeURIComponent(idToken)}`;
}

export function isIdTokenStale(idToken: string | null, now: number = Date.now()): boolean {
  if (!idToken) return true;
  try {
    const part = idToken.split('.')[1] ?? '';
    const payload = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: unknown };
    return typeof payload.exp !== 'number' || payload.exp * 1000 < now + 60_000;
  } catch {
    return true;
  }
}

export const RELOGIN_GUARD_KEY = 'lh_relogin_at';
export const UUID_STORAGE_KEY = 'lh_uuid';

export function reloginAllowed(lastAttempt: number, now: number = Date.now()): boolean {
  return now - lastAttempt >= 60_000;
}
