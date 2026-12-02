import { lineAccounts } from '@schema';
import { and, asc, db, eq, isNull } from 'void/db';
import { issueChannelAccessToken } from '../line';
import { jstNow, toJstString } from '../time';
import type { JobContext } from '../jobs/context';
import type { LineAccountRow } from './serialize';

export const REFRESH_THRESHOLD_MS = 7 * 24 * 60 * 60_000;
const CLAIM_MS = 10 * 60_000;

export function shouldRefreshToken(account: Pick<LineAccountRow, 'tokenExpiresAt'>, nowMs: number = Date.now()): boolean {
  if (!account.tokenExpiresAt) return true;
  const expiresAt = new Date(account.tokenExpiresAt).getTime();
  if (Number.isNaN(expiresAt)) return true;
  return expiresAt - nowMs < REFRESH_THRESHOLD_MS;
}

async function claimRefresh(account: LineAccountRow, nowMs: number): Promise<string | null> {
  const claimValue = toJstString(new Date(nowMs + REFRESH_THRESHOLD_MS + CLAIM_MS));
  const sameAsRead =
    account.tokenExpiresAt === null ? isNull(lineAccounts.tokenExpiresAt) : eq(lineAccounts.tokenExpiresAt, account.tokenExpiresAt);
  const claimed = await db
    .update(lineAccounts)
    .set({ tokenExpiresAt: claimValue })
    .where(and(eq(lineAccounts.id, account.id), eq(lineAccounts.isActive, 1), sameAsRead))
    .returning({ id: lineAccounts.id });
  return claimed.length > 0 ? claimValue : null;
}

async function releaseClaim(account: LineAccountRow, claimValue: string): Promise<void> {
  await db
    .update(lineAccounts)
    .set({ tokenExpiresAt: account.tokenExpiresAt })
    .where(and(eq(lineAccounts.id, account.id), eq(lineAccounts.tokenExpiresAt, claimValue)));
}

export async function refreshLineAccessTokens(ctx: JobContext): Promise<void> {
  const accounts = await db
    .select()
    .from(lineAccounts)
    .where(eq(lineAccounts.isActive, 1))
    .orderBy(asc(lineAccounts.displayOrder), asc(lineAccounts.createdAt));

  for (const account of accounts) {
    const nowMs = ctx.now.getTime();
    if (!shouldRefreshToken(account, nowMs)) continue;
    const claimValue = await claimRefresh(account, nowMs);
    if (!claimValue) continue;

    try {
      const token = await issueChannelAccessToken(account.channelId, account.channelSecret);
      const expiresAt = toJstString(new Date(Date.now() + token.expires_in * 1000));
      await db
        .update(lineAccounts)
        .set({ channelAccessToken: token.access_token, tokenExpiresAt: expiresAt, updatedAt: jstNow() })
        .where(eq(lineAccounts.id, account.id));
      ctx.logger.info(`[token-refresh] refreshed ${account.id} (expires ${expiresAt})`);
    } catch (err) {
      ctx.logger.error(`[token-refresh] failed for ${account.id}`, err instanceof Error ? err.message : err);
      try {
        await releaseClaim(account, claimValue);
      } catch (releaseErr) {
        ctx.logger.error(`[token-refresh] failed to release claim for ${account.id}`, releaseErr);
      }
    }
  }
}
