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

export function liffIdFromUrl(liffUrl: string | undefined): string | null {
  return liffUrl?.match(/liff\.line\.me\/([0-9]+-[A-Za-z0-9]+)/)?.[1] ?? null;
}

export type LoginDestination =
  | { kind: 'ok'; channelId: string; liffUrl: string; poolAccount: string }
  | { kind: 'pool_unavailable' }
  | { kind: 'unconfigured' };

type PoolPick = { kind: 'account'; account: LineAccountRow } | { kind: 'none' } | { kind: 'unavailable' };

async function pickPoolAccount(pool: ActivePool): Promise<PoolPick> {
  const account = await getRandomPoolAccount(pool.id);
  if (account) return { kind: 'account', account };
  if ((await countPoolAccounts(pool.id)) === 0) return { kind: 'account', account: pool.activeAccount };
  return { kind: 'unavailable' };
}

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
