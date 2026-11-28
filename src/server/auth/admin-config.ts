// 管理画面の cookie と CORS の決め方。
// 管理画面と API が別サイト（*.pages.dev と *.workers.dev など）だと、cookie は
// SameSite=None; Secure でしか届かない。届かない cookie を黙って出さないよう、
// 設定の食い違いは misconfigured として返し、login が 500 で断る。

export type AdminSameSite = 'Strict' | 'Lax' | 'None';

export interface AdminAuthEnv {
  WORKER_URL?: string;
  ADMIN_ORIGIN?: string;
  ADMIN_COOKIE_SAMESITE?: string;
  ADMIN_ALLOW_CROSS_SITE?: string;
}

export interface AdminAuthConfig {
  allowedOrigins: string[];
  sameSite: AdminSameSite;
  secure: true;
  crossSite: boolean;
  misconfigured: string | null;
}

/** サブドメインごとに別サイトとして扱うホスト（Public Suffix List のうち、この配備で使うものだけ） */
const MULTI_TENANT_SUFFIXES = ['pages.dev', 'workers.dev', 'github.io', 'vercel.app', 'netlify.app'];

export function stripTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

export function isLoopbackOrigin(value: string | null | undefined): boolean {
  if (!value) return false;
  try {
    const host = new URL(value).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  } catch {
    return false;
  }
}

export function normalizeOrigin(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

export function registrableDomain(host: string): string {
  const labels = host.toLowerCase().split('.').filter(Boolean);
  if (labels.length <= 2) return labels.join('.');
  for (const suffix of MULTI_TENANT_SUFFIXES) {
    const size = suffix.split('.').length;
    if (labels.slice(-size).join('.') === suffix) return labels.slice(-(size + 1)).join('.');
  }
  return labels.slice(-2).join('.');
}

export function isCrossSite(originA: string, originB: string): boolean {
  try {
    return registrableDomain(new URL(originA).hostname) !== registrableDomain(new URL(originB).hostname);
  } catch {
    // 分からないときは、安全側としてクロスサイトとみなす
    return true;
  }
}

function parseSameSite(value: string | undefined): AdminSameSite | null {
  switch (value?.trim().toLowerCase()) {
    case 'strict':
      return 'Strict';
    case 'lax':
      return 'Lax';
    case 'none':
      return 'None';
    default:
      return null;
  }
}

export function parseAllowedOrigins(env: AdminAuthEnv): string[] {
  if (!env.ADMIN_ORIGIN) return [];
  return env.ADMIN_ORIGIN.split(',')
    .map((value) => normalizeOrigin(value.trim()))
    .filter((value): value is string => value !== null);
}

/**
 * 許可リストの origin と同じか。Cloudflare Pages はプロジェクトの origin と、
 * 配備ごとのプレビュー（`https://<hash>.<project>.pages.dev`）を同じものとして扱う。
 */
export function isAllowedAdminOrigin(origin: string, allowedOrigin: string): boolean {
  const candidate = normalizeOrigin(origin);
  const allowed = normalizeOrigin(allowedOrigin);
  if (!candidate || !allowed) return false;
  if (stripTrailingSlash(candidate) === stripTrailingSlash(allowed)) return true;
  try {
    const a = new URL(candidate);
    const b = new URL(allowed);
    if (a.protocol !== b.protocol) return false;
    const isPages = (u: URL) => u.hostname.toLowerCase().endsWith('.pages.dev');
    if (!isPages(a) || !isPages(b)) return false;
    return registrableDomain(a.hostname) === registrableDomain(b.hostname);
  } catch {
    return false;
  }
}

export function resolveAdminAuthConfig(
  env: AdminAuthEnv,
  opts: { requestOrigin?: string } = {},
): AdminAuthConfig {
  const allowedOrigins = parseAllowedOrigins(env);
  // WORKER_URL が無いときは、リクエストの origin（= Worker 自身）で判定する
  const workerOrigin = normalizeOrigin(env.WORKER_URL) ?? normalizeOrigin(opts.requestOrigin);
  const crossSite =
    allowedOrigins.length > 0 &&
    workerOrigin !== null &&
    allowedOrigins.some((origin) => isCrossSite(origin, workerOrigin));

  const sameSite: AdminSameSite =
    parseSameSite(env.ADMIN_COOKIE_SAMESITE) ?? (env.ADMIN_ALLOW_CROSS_SITE === 'true' ? 'None' : 'Lax');

  let misconfigured: string | null = null;
  if (crossSite && sameSite !== 'None') {
    misconfigured =
      `Admin origin (${allowedOrigins.join(', ')}) is cross-site to the Worker API ` +
      `(${env.WORKER_URL ?? 'unset'}); a SameSite=${sameSite} session cookie will not be ` +
      `sent and login would break. Either serve the admin under a same-site custom domain, ` +
      `or set ADMIN_ALLOW_CROSS_SITE=true (issues SameSite=None; Secure cookies).`;
  } else if (sameSite === 'None' && allowedOrigins.length === 0) {
    misconfigured =
      `SameSite=None admin cookies require an explicit ADMIN_ORIGIN allowlist for ` +
      `credentialed CORS, but ADMIN_ORIGIN is unset.`;
  }

  return { allowedOrigins, sameSite, secure: true, crossSite, misconfigured };
}

/**
 * CORS で反射する origin。許可しないときは ''（Access-Control-Allow-Origin を付けない）。
 * Origin の無い呼び出し（SDK、MCP、サーバー間）と同一 origin は常に許す。
 */
export function resolveCorsOrigin(
  env: AdminAuthEnv,
  origin: string | null | undefined,
  requestUrl: string,
): string {
  let requestOrigin = '';
  try {
    requestOrigin = new URL(requestUrl).origin;
  } catch {
    requestOrigin = '';
  }
  if (!origin) return requestOrigin;

  // ローカル開発: Worker が loopback で動いているときだけ、loopback の Origin を許す
  if (isLoopbackOrigin(requestOrigin) && isLoopbackOrigin(origin)) return origin;

  const normalized = normalizeOrigin(origin);
  if (!normalized) return '';
  if (requestOrigin && stripTrailingSlash(normalized) === stripTrailingSlash(requestOrigin)) return normalized;

  const allowedOrigins = parseAllowedOrigins(env);
  if (allowedOrigins.some((allowed) => isAllowedAdminOrigin(normalized, allowed))) return normalized;
  if (allowedOrigins.length === 0 && /^https?:\/\//.test(normalized)) warnMissingAdminOrigin(env, requestUrl);
  return '';
}

// 設定漏れの知らせは、読み込まれた Worker ごとに1回だけ出す。認可には関わらない。
let warnedMissingAdminOrigin = false;

function warnMissingAdminOrigin(env: AdminAuthEnv, requestUrl: string): void {
  if (warnedMissingAdminOrigin) return;
  let pathname: string;
  try {
    pathname = new URL(requestUrl).pathname;
  } catch {
    return;
  }
  if (!pathname.startsWith('/api/auth/')) return;
  warnedMissingAdminOrigin = true;
  const configured = Boolean(env.ADMIN_ORIGIN?.trim());
  // Origin、パス、設定値は書かない（誤って秘密を入れた値をログに残さない）
  console.warn(
    JSON.stringify({
      component: 'admin-auth',
      code: configured ? 'admin_origin_invalid' : 'admin_origin_empty',
      message: configured
        ? 'ADMIN_ORIGIN is set but contains no parseable origins. Use an absolute admin URL including https://.'
        : 'ADMIN_ORIGIN is empty. Set it to the admin URL; enable ADMIN_ALLOW_CROSS_SITE for a cross-site admin.',
    }),
  );
}
