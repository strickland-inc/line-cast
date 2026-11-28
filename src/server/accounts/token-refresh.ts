// チャネルアクセストークンの自動更新。
// 有効なアカウントごとに、token_expires_at が NULL か残り 7 日未満なら、client_credentials で 30 日のトークンを取り直す。
// env の LINE_CHANNEL_ACCESS_TOKEN は変えない。失敗はログだけ。
import { lineAccounts } from '@schema';
import { and, asc, db, eq, isNull } from 'void/db';
import { issueChannelAccessToken } from '../line';
import { jstNow, toJstString } from '../time';
import type { JobContext } from '../jobs/context';
import type { LineAccountRow } from './serialize';

export const REFRESH_THRESHOLD_MS = 7 * 24 * 60 * 60_000;
/** 取り直しを予約しておく時間。この間はほかの cron が同じアカウントを取りに行かない */
const CLAIM_MS = 10 * 60_000;

export function shouldRefreshToken(account: Pick<LineAccountRow, 'tokenExpiresAt'>, nowMs: number = Date.now()): boolean {
  if (!account.tokenExpiresAt) return true;
  const expiresAt = new Date(account.tokenExpiresAt).getTime();
  // 読めない値も「期限が分からない」として取り直す
  if (Number.isNaN(expiresAt)) return true;
  return expiresAt - nowMs < REFRESH_THRESHOLD_MS;
}

/**
 * cron が重なっても同じアカウントのトークンを 2 回発行しないよう、発行の前に token_expires_at を
 * 「読んだときの値」を条件に、閾値の少し先へ進める UPDATE で予約する。予約できたものだけが発行する。発行に失敗したら、予約した値のままなら元の値に戻し、次の tick で再試行する。
 */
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
