// LIFF の URL の読み方。
// 画面に依らない純粋な関数だけを置き、tests/ui/liff/ で確かめる。

/** `?page=` で選ぶ画面。どれにも当たらないものは友だち追加の流れ（link）に落とす */
export type LiffPage = 'link' | 'book' | 'salon-book' | 'event' | 'event-me' | 'webinar' | 'affiliate' | 'form';

const KNOWN_PAGES: ReadonlySet<string> = new Set(['book', 'salon-book', 'event', 'event-me', 'webinar', 'affiliate', 'form']);

/** パスが `/book` なら book、そうでなければ `?page=`。無い・知らない値は link */
export function resolvePage(pathname: string, search: URLSearchParams): LiffPage {
  if (pathname.replace(/^\/+/, '') === 'book') return 'book';
  const page = search.get('page');
  return page && KNOWN_PAGES.has(page) ? (page as LiffPage) : 'link';
}

/** `https://liff.line.me/<LIFF ID>` か LIFF ID そのものから LIFF ID を取り出す */
export function liffIdFromUrl(value: string | null | undefined): string {
  if (!value) return '';
  return value.trim().replace(/^https:\/\/liff\.line\.me\//, '').split(/[/?#]/)[0] ?? '';
}

/** `?liffId=`（LIFF のエンドポイント URL に付ける）を優先し、無ければ既定の LIFF ID */
export function detectLiffId(search: URLSearchParams, fallback: string): string {
  return search.get('liffId') || fallback;
}

/**
 * リダイレクト先の検査（src/server/liff/login.ts と同じ判定。サーバーの処理はブラウザに持ち込めないので別に持つ）。
 * javascript:・data:・vbscript:・file:、`//`、制御文字、絶対 URL でもルート相対でもないものを拒む
 */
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

/**
 * 計測リンクへ戻すときは `lt=<ID トークン>` を足す（`/t/:linkId` が LINE に照会して、クリックの持ち主を知る）。
 * 足すのはこの Worker（`origin`）の `/t/` だけ。別のホストへ `?redirect=` で飛ばすとき、トークンを渡さない
 */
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

/**
 * LINE アプリの外の LIFF は、期限切れの ID トークンを返し続ける。exp まで 60 秒を切ったものも古いとみなす
 * （途中で切れて 401 にならないように）
 */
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

/** ログインのやり直しは 1 分に 1 回まで（ログインを取り消したときなどに、転送が止まらなくなるのを防ぐ） */
export function reloginAllowed(lastAttempt: number, now: number = Date.now()): boolean {
  return now - lastAttempt >= 60_000;
}
