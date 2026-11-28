// 友だち追加の行き先（LINE ログインのチャネルと LIFF）の決め方。
// `/auth/line`、`/auth/oauth`、`/r/:ref` は少しずつ違う。配った URL の挙動を変えないため、違いはそのまま残している。
import { env } from 'void/env';
import {
  countPoolAccounts,
  getActiveEntryRouteByRefCode,
  getActiveTrafficPoolById,
  getActiveTrafficPoolBySlug,
  getRandomPoolAccount,
} from '../acquisition';
import { getAffiliateLinkByRefCode, incrementAffiliateLinkClick } from '../affiliates/links';
import { getLineAccount } from '../line';
import { getLineAccountByChannelId } from '../tags';

type LineAccountRow = NonNullable<Awaited<ReturnType<typeof getLineAccount>>>;
type ActivePool = NonNullable<Awaited<ReturnType<typeof getActiveTrafficPoolBySlug>>>;

export function liffUrlFor(liffId: string): string {
  return `https://liff.line.me/${liffId}`;
}

/** `https://liff.line.me/<id>` から LIFF ID を取る */
export function liffIdFromUrl(liffUrl: string | undefined): string | null {
  return liffUrl?.match(/liff\.line\.me\/([0-9]+-[A-Za-z0-9]+)/)?.[1] ?? null;
}

export type LoginDestination =
  | { kind: 'ok'; channelId: string; liffUrl: string; /** プールで選んだアカウントの channel_id。state の account に入れる */ poolAccount: string }
  | { kind: 'pool_unavailable' }
  | { kind: 'unconfigured' };

type PoolPick = { kind: 'account'; account: LineAccountRow } | { kind: 'none' } | { kind: 'unavailable' };

/**
 * プールからアカウントを1つ選ぶ。有効な pool_accounts からランダム。pool_accounts が 0 行なら
 * プールの active_account（移行期の扱い）。行はあるが全部無効なら unavailable。
 */
async function pickPoolAccount(pool: ActivePool): Promise<PoolPick> {
  const account = await getRandomPoolAccount(pool.id);
  if (account) return { kind: 'account', account };
  if ((await countPoolAccounts(pool.id)) === 0) return { kind: 'account', account: pool.activeAccount };
  return { kind: 'unavailable' };
}

/**
 * `/auth/line` の順: `?account=` → 流入経路のプール（有効なものだけ）→ `?pool=` → `main` → env。
 * `account` はログインのチャネルか LIFF のどちらかがあれば確定する。
 */
export async function resolveLoginDestination(input: { ref: string; account: string; pool: string }): Promise<LoginDestination> {
  let channelId = env.LINE_LOGIN_CHANNEL_ID;
  let liffUrl = env.LIFF_URL;
  let poolAccount = '';

  let accountResolved = false;
  if (input.account) {
    const account = await getLineAccountByChannelId(input.account);
    if (account?.loginChannelId) channelId = account.loginChannelId;
    if (account?.liffId) liffUrl = liffUrlFor(account.liffId);
    accountResolved = Boolean(account?.loginChannelId || account?.liffId);
  }

  if (!accountResolved) {
    let pool: ActivePool | null = null;
    if (input.ref) {
      const route = await getActiveEntryRouteByRefCode(input.ref);
      if (route?.poolId) pool = await getActiveTrafficPoolById(route.poolId);
    }
    pool ??= await getActiveTrafficPoolBySlug(input.pool || 'main');
    if (pool) {
      const pick = await pickPoolAccount(pool);
      if (pick.kind === 'unavailable') return { kind: 'pool_unavailable' };
      if (pick.kind === 'account') {
        if (pick.account.loginChannelId) channelId = pick.account.loginChannelId;
        if (pick.account.liffId) liffUrl = liffUrlFor(pick.account.liffId);
        poolAccount = pick.account.channelId;
      }
    }
  }

  if (!channelId || !liffUrl) return { kind: 'unconfigured' };
  return { kind: 'ok', channelId, liffUrl, poolAccount };
}

/**
 * `/auth/oauth` の順: `?account=` があればそのログインのチャネル（無ければ env。プールに進まない）、
 * 無ければ `?pool=`・`main` のプール。流入経路のプールは見ない。
 */
export async function resolveOAuthDestination(input: { account: string; pool: string }): Promise<LoginDestination> {
  let channelId = env.LINE_LOGIN_CHANNEL_ID;
  let poolAccount = '';
  if (input.account) {
    const account = await getLineAccountByChannelId(input.account);
    if (account?.loginChannelId) channelId = account.loginChannelId;
  } else {
    const pool = await getActiveTrafficPoolBySlug(input.pool || 'main');
    if (pool) {
      const pick = await pickPoolAccount(pool);
      if (pick.kind === 'unavailable') return { kind: 'pool_unavailable' };
      if (pick.kind === 'account') {
        if (pick.account.loginChannelId) channelId = pick.account.loginChannelId;
        poolAccount = pick.account.channelId;
      }
    }
  }
  if (!channelId) return { kind: 'unconfigured' };
  return { kind: 'ok', channelId, liffUrl: env.LIFF_URL, poolAccount };
}

/**
 * `/r/:ref` の LIFF の決め方: `?account=`（LIFF があれば確定）→ 流入経路のプール → アフィリエイトのリンク
 * （クリックを数え、そのリンクのアカウントの LIFF。プールは使わない）→ `?pool=`・`main` → env。
 * プールのアカウントが全部無効でも 503 にせず env の LIFF で進む（/auth/line とは違う）。
 */
export async function resolveLandingLiffUrl(input: { ref: string; account: string; pool: string }): Promise<string | null> {
  let liffUrl: string | undefined = env.LIFF_URL;

  if (input.account) {
    const account = await getLineAccountByChannelId(input.account);
    if (account?.liffId) return liffUrlFor(account.liffId);
  }

  let pool: ActivePool | null = null;
  const route = await getActiveEntryRouteByRefCode(input.ref);
  if (route?.poolId) pool = await getActiveTrafficPoolById(route.poolId);

  let affiliateResolved = false;
  if (!route) {
    const link = await getAffiliateLinkByRefCode(input.ref);
    if (link) {
      await incrementAffiliateLinkClick(input.ref);
      affiliateResolved = true;
      if (link.lineAccountId) {
        const account = await getLineAccount(link.lineAccountId);
        if (account?.liffId) liffUrl = liffUrlFor(account.liffId);
      }
    }
  }

  if (!pool && !affiliateResolved) pool = await getActiveTrafficPoolBySlug(input.pool || 'main');
  if (pool) {
    const pick = await pickPoolAccount(pool);
    if (pick.kind === 'account' && pick.account.liffId) liffUrl = liffUrlFor(pick.account.liffId);
  }
  return liffUrl || null;
}
