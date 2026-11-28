// GET /admin/sso?token=…。外部の発行元が作った署名つきトークンを、owner の管理画面セッションに換える（公開）。
// ADMIN_SSO_SECRET が無ければ、登録の無いパスと同じ 404。拒否の理由は利用者に返さず、どれも同じ 403 の画面にする。
// セッションは env API_KEY でログインしたときと同じ cookie（lh_admin_session と lh_csrf）。
import { defineHandler } from 'void';
import { env } from 'void/env';
import { createSession, adminAuthConfig } from '../../src/server/auth/session';
import { escapeHtml, messagePage } from '../../src/server/platform/setup';
import {
  ADMIN_SSO_MIN_SECRET_LENGTH,
  adminHomeUrl,
  consumeSsoJti,
  sanitizeForLog,
  verifyAdminSsoToken,
} from '../../src/server/platform/sso';

const LOG = '[admin-sso]';

const DENIED_PAGE = messagePage(
  'ログインできませんでした',
  'このリンクは無効か、既に使用されています。<br>発行元からもう一度アクセスし直してください。',
  { noindex: true },
);

function configError(message: string): string {
  return messagePage('設定エラー', escapeHtml(message), { noindex: true });
}

function noStore(res: Response): Response {
  res.headers.set('Cache-Control', 'no-store');
  res.headers.set('Referrer-Policy', 'no-referrer');
  res.headers.set('X-Robots-Tag', 'noindex');
  return res;
}

export const GET = defineHandler(async (c) => {
  const secret = env.ADMIN_SSO_SECRET?.trim();
  if (!secret) return c.notFound();

  if (secret.length < ADMIN_SSO_MIN_SECRET_LENGTH) {
    console.error(`${LOG} refused — ADMIN_SSO_SECRET must be at least ${ADMIN_SSO_MIN_SECRET_LENGTH} characters`);
    return noStore(c.html(configError(`ADMIN_SSO_SECRET は ${ADMIN_SSO_MIN_SECRET_LENGTH} 文字以上で設定してください。`), 500));
  }
  if (!env.API_KEY) {
    console.error(`${LOG} refused — API_KEY is not configured`);
    return noStore(c.html(configError('API_KEY が設定されていません。'), 500));
  }
  const config = adminAuthConfig(c);
  if (config.misconfigured) {
    console.error(`${LOG} refused — misconfigured topology: ${config.misconfigured}`);
    return noStore(c.html(configError(config.misconfigured), 500));
  }

  const token = c.req.query('token') ?? '';
  if (!token) {
    console.warn(`${LOG} rejected reason=missing_token`);
    return noStore(c.html(DENIED_PAGE, 403));
  }

  const now = Math.floor(Date.now() / 1000);
  const verified = await verifyAdminSsoToken(secret, token, now);
  if (!verified.ok) {
    console.warn(`${LOG} rejected reason=${verified.reason}`);
    return noStore(c.html(DENIED_PAGE, 403));
  }

  const { jti, exp, sub } = verified.payload;
  const subject = sanitizeForLog(sub);

  // 使い捨てにできないなら、セッションを出さずに閉じる
  let ledger: Awaited<ReturnType<typeof consumeSsoJti>>;
  try {
    ledger = await consumeSsoJti(jti, exp, now);
  } catch (error) {
    console.error(`${LOG} refused — replay ledger unavailable (sso_jti)`, error);
    return noStore(c.html(configError('SSO のリプレイ防止テーブルを利用できません。'), 500));
  }
  if (!ledger.consumed) {
    console.warn(`${LOG} rejected reason=replay jti=${jti} sub=${subject}`);
    return noStore(c.html(DENIED_PAGE, 403));
  }

  console.log(`${LOG} accepted jti=${jti} sub=${subject} exp=${exp} purged=${ledger.purged}`);
  createSession(c, env.API_KEY, config.sameSite);
  return noStore(
    c.redirect(
      adminHomeUrl({ ADMIN_ORIGIN: env.ADMIN_ORIGIN, ADMIN_PUBLIC_URL: env.ADMIN_PUBLIC_URL }) as Parameters<typeof c.redirect>[0],
      302,
    ),
  );
});
