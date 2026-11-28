// /api の認証の門。line-harness-oss の公開ルートのうち、`/api/public/media-inquiries` と `/api/meet-callback` は公開にしない
// （前者は外部へ個人情報を送る口、後者は署名なしで呼べてしまう）。
// /api で始まらないパス（ページ、/webhook、/t、/r、/auth など）は素通しする。守るならルート自身が守る。
import type { Context, MiddlewareHandler } from 'hono';
import { SAFE_METHODS, verifyCsrf } from './csrf';
import { authenticateApiToken, readCredentials } from './session';

export type ApiAccess = 'skip' | 'public' | 'optional' | 'staff';

interface PublicRule {
  /** 完全一致の文字列か、正規表現 */
  path: string | RegExp;
  /** 指定したメソッドのときだけ公開。省略すると全メソッド */
  method?: string;
  /** 前方一致で見るか */
  prefix?: boolean;
}

/**
 * 認証しない /api。ここに足すなら、そのルートの中で署名、トークン、HMAC のどれかを必ず確かめる。
 */
export const PUBLIC_API_RULES: readonly PublicRule[] = [
  // LIFF のフォーム操作。ルートが LINE の ID トークンを確かめる
  { method: 'POST', path: /^\/api\/forms\/[^/]+\/submit$/ },
  { method: 'POST', path: /^\/api\/forms\/[^/]+\/opened$/ },
  { method: 'POST', path: /^\/api\/forms\/[^/]+\/partial$/ },
  { path: '/api/affiliates/click' },
  // <img src> で取る画像。Authorization ヘッダを付けられない。
  // `/api/rich-menu-groups/external/:id/image` は公開にしない。cookie の GET は CSRF が要らないので <img> で読める
  { path: '/api/rich-menu-images/', prefix: true },
  { path: '/api/liff/', prefix: true },
  { path: '/api/auth/login' },
  { path: '/api/auth/logout' },
  { path: '/api/integrations/stripe/webhook' },
  { path: /^\/api\/webhooks\/incoming\/[^/]+\/receive$/ },
  // Google の OAuth の戻り。ルートが署名と期限つきの state を確かめる
  { method: 'GET', path: '/api/booking/google-calendar/oauth/callback' },
  { path: '/api/qr' },
  { path: '/api/health' },
  { method: 'POST', path: '/api/meet-callback' }, // staff 認証の代わりに、ルートが X-Meet-Callback-Secret を env MEET_CALLBACK_SECRET と時間一定で照合する
];

function matches(rule: PublicRule, method: string, path: string): boolean {
  if (rule.method && rule.method !== method) return false;
  if (typeof rule.path !== 'string') return rule.path.test(path);
  return rule.prefix ? path.startsWith(rule.path) : path === rule.path;
}

/** パスとメソッドから、認証の扱いを決める */
export function apiAccessFor(method: string, path: string): ApiAccess {
  if (!path.startsWith('/api/')) return 'skip';
  const upper = method.toUpperCase();
  // フォームの定義は LIFF が送信前に読むので公開。staff が呼べば全項目を返せるよう、通れば staff を入れる
  if (upper === 'GET' && /^\/api\/forms\/[^/]+$/.test(path)) return 'optional';
  if (PUBLIC_API_RULES.some((rule) => matches(rule, upper, path))) return 'public';
  return 'staff';
}

function unauthorized(c: Context) {
  return c.json({ success: false as const, error: 'Unauthorized' }, 401);
}

export const apiAuthGuard: MiddlewareHandler = async (c, next) => {
  const path = new URL(c.req.url).pathname;
  const access = apiAccessFor(c.req.method, path);
  if (access === 'skip' || access === 'public') return next();

  const { bearer, cookie, token } = readCredentials(c);
  const staff = await authenticateApiToken(token);

  if (access === 'optional') {
    if (staff) c.set('staff', staff);
    return next();
  }

  if (!staff) return unauthorized(c);

  // cookie だけで通った変更系は CSRF を確かめる
  if (!bearer && cookie && !SAFE_METHODS.has(c.req.method.toUpperCase()) && !verifyCsrf(c)) {
    return c.json({ success: false as const, error: 'CSRF token mismatch' }, 403);
  }

  c.set('staff', staff);
  return next();
};
