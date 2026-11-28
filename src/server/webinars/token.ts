// HLS の配信 URL に埋めるトークン。
// `<exp>.<base64url(HMAC-SHA256(LINE_CHANNEL_SECRET, "<slug>:<exp>"))>`。exp は epoch 秒。
// 視聴者には結び付かない（URL を知る人は exp まで見られる）。DRM ではなく、直リンクの抑止が目的。

function base64Url(buf: ArrayBuffer): string {
  let s = '';
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sign(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return base64Url(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)));
}

export async function signWebinarToken(secret: string, slug: string, exp: number): Promise<string> {
  return `${exp}.${await sign(secret, `${slug}:${exp}`)}`;
}

/** 署名が合い、期限内なら true。比較は時間一定 */
export async function verifyWebinarToken(secret: string, slug: string, token: string, now: number): Promise<boolean> {
  const dot = token.indexOf('.');
  if (dot <= 0 || !secret) return false;
  const expText = token.slice(0, dot);
  if (!/^\d+$/.test(expText)) return false;
  const exp = Number(expText);
  if (!Number.isFinite(exp) || exp < now) return false;
  const expected = await sign(secret, `${slug}:${exp}`);
  const actual = token.slice(dot + 1);
  if (expected.length !== actual.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ actual.charCodeAt(i);
  return diff === 0;
}
