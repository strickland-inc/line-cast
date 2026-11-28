// LINE ログイン（認可の URL、認可コードの交換）と LIFF のトークンの検証、チャネルアクセストークンの発行。
import { LINE_API_ORIGIN } from './client';
import { LineApiError } from './errors';

/** LINE ログインの認可画面。ブラウザをここへ転送する（API の呼び出しではない） */
export const LINE_LOGIN_AUTHORIZE_URL = 'https://access.line.me/oauth2/v2.1/authorize';

export interface LoginTokens {
  access_token: string;
  id_token: string;
}

/**
 * 認可コードをトークンに替える（POST /oauth2/v2.1/token）。通らなければ null（理由はログに残す）。
 * `/auth/callback` が使う。
 */
export async function exchangeLoginCode(input: {
  code: string;
  redirectUri: string;
  channelId: string;
  channelSecret: string;
}): Promise<LoginTokens | null> {
  const res = await fetch(`${LINE_API_ORIGIN}/oauth2/v2.1/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: input.code,
      redirect_uri: input.redirectUri,
      client_id: input.channelId,
      client_secret: input.channelSecret,
    }),
  });
  if (!res.ok) {
    console.error('Token exchange failed:', await res.text().catch(() => ''));
    return null;
  }
  const tokens = (await res.json().catch(() => null)) as Partial<LoginTokens> | null;
  return tokens?.access_token && tokens.id_token ? { access_token: tokens.access_token, id_token: tokens.id_token } : null;
}

/** ID トークンを検証した中身（https://developers.line.biz/ja/reference/line-login/#verify-id-token） */
export interface VerifiedIdToken {
  iss: string;
  sub: string;
  aud: string;
  exp: number;
  iat: number;
  nonce?: string;
  amr?: string[];
  name?: string;
  picture?: string;
  email?: string;
}

/**
 * ID トークンを LINE に照会する（POST /oauth2/v2.1/verify）。通らなければ null。
 * `clientId` は LINE ログインのチャネル ID。
 */
export async function verifyIdToken(
  idToken: string,
  clientId: string,
  options: { nonce?: string; userId?: string } = {},
): Promise<VerifiedIdToken | null> {
  const form = new URLSearchParams({ id_token: idToken, client_id: clientId });
  if (options.nonce) form.set('nonce', options.nonce);
  if (options.userId) form.set('user_id', options.userId);
  const res = await fetch(`${LINE_API_ORIGIN}/oauth2/v2.1/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
  });
  if (!res.ok) {
    await res.body?.cancel();
    return null;
  }
  const verified = (await res.json().catch(() => null)) as VerifiedIdToken | null;
  return verified?.sub ? verified : null;
}

/**
 * ID トークンを、候補のチャネルで順に照会する。最初に通ったものの sub（LINE のユーザー ID）を返す。
 * 候補は env LINE_LOGIN_CHANNEL_ID と各アカウントの login_channel_id。
 */
export async function verifyIdTokenForChannels(idToken: string, channelIds: string[]): Promise<VerifiedIdToken | null> {
  for (const channelId of new Set(channelIds.filter(Boolean))) {
    const verified = await verifyIdToken(idToken, channelId);
    if (verified) return verified;
  }
  return null;
}

export interface VerifiedAccessToken {
  scope: string;
  /** トークンを発行した LINE ログインのチャネル ID。自分のチャネルかを必ず確かめる */
  client_id: string;
  expires_in: number;
}

/** アクセストークンを LINE に照会する（GET /oauth2/v2.1/verify）。通らなければ null */
export async function verifyAccessToken(accessToken: string): Promise<VerifiedAccessToken | null> {
  const res = await fetch(`${LINE_API_ORIGIN}/oauth2/v2.1/verify?access_token=${encodeURIComponent(accessToken)}`);
  if (!res.ok) {
    await res.body?.cancel();
    return null;
  }
  const verified = (await res.json().catch(() => null)) as VerifiedAccessToken | null;
  return verified?.client_id ? verified : null;
}

/** LINE ログインのアクセストークンでプロフィールを取る（GET /v2/profile）。通らなければ null */
export async function getLoginProfile(
  accessToken: string,
): Promise<{ userId: string; displayName: string; pictureUrl?: string; statusMessage?: string } | null> {
  const res = await fetch(`${LINE_API_ORIGIN}/v2/profile`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) {
    await res.body?.cancel();
    return null;
  }
  return (await res.json().catch(() => null)) as { userId: string; displayName: string } | null;
}

export interface IssuedChannelToken {
  access_token: string;
  /** 秒。短期のトークンは 30 日 */
  expires_in: number;
  token_type: string;
}

/**
 * チャネルアクセストークンを発行する（POST /v2/oauth/accessToken、client_credentials）。
 * cron が、期限の 7 日前から取り直すのに使う。
 */
export async function issueChannelAccessToken(channelId: string, channelSecret: string): Promise<IssuedChannelToken> {
  const path = '/v2/oauth/accessToken';
  const res = await fetch(`${LINE_API_ORIGIN}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: channelId, client_secret: channelSecret }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new LineApiError(res.status, res.statusText, text, path);
  }
  return (await res.json()) as IssuedChannelToken;
}
