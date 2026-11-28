// アカウントを横断した重複除外の一斉配信。
// 同じ人（プロフィール画像の URL の利用者部分、users の UUID、それも無ければ友だちの行）を、
// 優先順の高いアカウントの1行にだけ割り当てて送る。
import { broadcasts, lineAccounts } from '@schema';
import { db, eq, inArray } from 'void/db';
import type { JobContext } from '../jobs/context';
import { jobClientForAccount } from '../jobs/context';
import { LineMonthlyLimitError } from '../line/errors';
import { sendAndLog } from '../line/send';
import type { Message } from '../line/types';
import { buildMessage } from '../messages/build';
import {
  assertNoUnresolvedBroadcastVariables,
  hasRecipientVariables,
  renderBroadcastMessageContent,
} from '../messages/render';
import { createBroadcastRetryKey } from '../messages/retry-key';
import { calculateStaggerDelay, varyBatchMessages } from '../messages/stealth';
import { getLinePlanQuotaShortfall, notifyQuotaAlert } from '../platform/quota-alert';
import { isQuotaExceeded } from '../platform/quota';
import { rawSql } from '../mileage/raw';
import { parseJsonArray, setBroadcastLastError, setBroadcastLineRequest, type BroadcastRow } from './repo';

export const MULTICAST_BATCH_SIZE = 500;
export const PERSONALIZED_PUSH_BATCH_SIZE = 10;
/** 1 回の実行でこの時間を超えたら残りを次の tick に回す（Worker の時間制限で止まらないため） */
export const DEDUP_MAX_RUN_MS = 10_000;

/** LINE のプロフィール画像の URL の利用者部分。チャネルが違っても同じ人なら同じ値になる */
const URL_TOKEN_SQL = `
  CASE
    WHEN f.picture_url LIKE 'https://sprofile.line-scdn.net/%' THEN SUBSTR(f.picture_url, 42, 80)
    WHEN f.picture_url LIKE 'https://profile.line-scdn.net/%' THEN SUBSTR(f.picture_url, 41, 80)
    ELSE NULL
  END`;

export interface DedupRecipient {
  friendId: string;
  lineUserId: string;
  identKey: string;
  displayName: string | null;
}

export interface DedupPreviewPerAccount {
  accountId: string;
  accountName: string;
  accountCountry: string | null;
  selectedCount: number;
  sendCount: number;
  excludedToHigherPriority: number;
  recipients: DedupRecipient[];
}

export interface DedupPreviewResult {
  totalSelected: number;
  uniqueRecipients: number;
  reduction: number;
  reductionRate: number;
  perAccount: DedupPreviewPerAccount[];
}

/**
 * 重複除外の試算（プレビューと送信の両方が使う）。追従中で line_account_id があり、
 * 選んだアカウントの友だちを、同じ人ごとに優先順（無ければ 999）→ 作成の古い順で1行に絞る。
 */
export async function computeDedupBroadcastPreview(
  accountIds: string[],
  dedupPriority: string[],
  targetTagId?: string | null,
): Promise<DedupPreviewResult> {
  if (accountIds.length === 0) return { totalSelected: 0, uniqueRecipients: 0, reduction: 0, reductionRate: 0, perAccount: [] };
  const priority = dedupPriority.filter((id) => accountIds.includes(id));
  const placeholders = accountIds.map(() => '?').join(', ');
  const caseExpr = priority.length === 0 ? '999' : `CASE line_account_id ${priority.map((_, i) => `WHEN ? THEN ${i}`).join(' ')} ELSE 999 END`;
  const tagFilter = targetTagId ? 'AND EXISTS (SELECT 1 FROM friend_tags ft WHERE ft.friend_id = f.id AND ft.tag_id = ?)' : '';
  const tagBind = targetTagId ? [targetTagId] : [];

  const selected = await db.all<{ line_account_id: string; cnt: number }>(
    rawSql(
      `SELECT f.line_account_id, COUNT(*) AS cnt FROM friends f
        WHERE f.is_following = 1 AND f.line_account_id IN (${placeholders}) AND f.line_account_id IS NOT NULL ${tagFilter}
        GROUP BY f.line_account_id`,
      [...accountIds, ...tagBind],
    ),
  );
  const selectedByAccount = new Map(selected.map((r) => [r.line_account_id, Number(r.cnt)]));
  const totalSelected = selected.reduce((sum, r) => sum + Number(r.cnt), 0);

  const ranked = await db.all<{ friend_id: string; line_user_id: string; line_account_id: string; ident_key: string; display_name: string | null }>(
    rawSql(
      `WITH selected AS (
         SELECT f.id AS friend_id, f.line_user_id, f.display_name, f.line_account_id, f.created_at,
                COALESCE(${URL_TOKEN_SQL}, 'uid:' || f.user_id, 'solo:' || f.id) AS ident_key
           FROM friends f
          WHERE f.is_following = 1 AND f.line_account_id IN (${placeholders}) AND f.line_account_id IS NOT NULL ${tagFilter}
       ),
       ranked AS (
         SELECT *, ROW_NUMBER() OVER (PARTITION BY ident_key ORDER BY ${caseExpr}, created_at ASC) AS rn FROM selected
       )
       SELECT friend_id, line_user_id, line_account_id, ident_key, display_name FROM ranked
        WHERE rn = 1 ORDER BY line_account_id, created_at`,
      [...accountIds, ...tagBind, ...priority],
    ),
  );
  const winnersByAccount = new Map<string, typeof ranked>();
  for (const row of ranked) {
    const list = winnersByAccount.get(row.line_account_id) ?? [];
    list.push(row);
    winnersByAccount.set(row.line_account_id, list);
  }

  const meta = await db
    .select({ id: lineAccounts.id, name: lineAccounts.name, country: lineAccounts.country })
    .from(lineAccounts)
    .where(inArray(lineAccounts.id, accountIds));
  const metaById = new Map(meta.map((m) => [m.id, m]));

  const uniqueRecipients = ranked.length;
  const reduction = totalSelected - uniqueRecipients;
  return {
    totalSelected,
    uniqueRecipients,
    reduction,
    reductionRate: totalSelected > 0 ? reduction / totalSelected : 0,
    perAccount: accountIds.map((id) => {
      const selectedCount = selectedByAccount.get(id) ?? 0;
      const winners = winnersByAccount.get(id) ?? [];
      const m = metaById.get(id);
      return {
        accountId: id,
        accountName: m?.name ?? id,
        accountCountry: m?.country ?? null,
        selectedCount,
        sendCount: winners.length,
        excludedToHigherPriority: selectedCount - winners.length,
        recipients: winners.map((w) => ({ friendId: w.friend_id, lineUserId: w.line_user_id, identKey: w.ident_key, displayName: w.display_name ?? null })),
      };
    }),
  };
}

async function activeAccountIds(ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db.select({ id: lineAccounts.id, isActive: lineAccounts.isActive }).from(lineAccounts).where(inArray(lineAccounts.id, ids));
  return new Set(rows.filter((r) => r.isActive === 1).map((r) => r.id));
}

/** 有効なアカウントだけの宛先（送信の実数）。プレビュー・送信前の見積り・total_count が同じ値を使う */
export async function activeDedupBreakdown(
  broadcast: Pick<BroadcastRow, 'accountIds' | 'dedupPriority' | 'targetTagId'>,
): Promise<{ total: number; missingName: number; perAccount: Array<{ accountId: string; sendCount: number }> }> {
  const preview = await computeDedupBroadcastPreview(
    parseJsonArray(broadcast.accountIds) ?? [],
    parseJsonArray(broadcast.dedupPriority) ?? [],
    broadcast.targetTagId ?? null,
  );
  const active = await activeAccountIds(preview.perAccount.map((a) => a.accountId));
  let total = 0;
  let missingName = 0;
  const perAccount: Array<{ accountId: string; sendCount: number }> = [];
  for (const a of preview.perAccount) {
    if (!active.has(a.accountId)) continue;
    total += a.recipients.length;
    missingName += a.recipients.filter((r) => !r.displayName?.trim()).length;
    perAccount.push({ accountId: a.accountId, sendCount: a.recipients.length });
  }
  return { total, missingName, perAccount };
}

interface DedupProgress {
  sentIdentKeys: string[];
  /** この配信で上限不足を通知したアカウント（tick ごとの連続通知を止める） */
  quotaNotifiedAccountIds?: string[];
}

function parseProgress(raw: string | null | undefined): DedupProgress {
  if (!raw) return { sentIdentKeys: [] };
  try {
    const parsed = JSON.parse(raw) as Partial<DedupProgress>;
    if (parsed && Array.isArray(parsed.sentIdentKeys)) {
      return {
        sentIdentKeys: parsed.sentIdentKeys.filter((s): s is string => typeof s === 'string'),
        ...(Array.isArray(parsed.quotaNotifiedAccountIds)
          ? { quotaNotifiedAccountIds: parsed.quotaNotifiedAccountIds.filter((s): s is string => typeof s === 'string') }
          : {}),
      };
    }
  } catch {
    // 壊れた進捗は最初からやり直す
  }
  return { sentIdentKeys: [] };
}

export interface DedupRunResult {
  totalCount: number;
  successCount: number;
  failedAccountIds: string[];
  /** 上限不足で飛ばしたアカウントの要約。sent にしたあと last_error へ書き戻す */
  quotaSkippedSummary: string | null;
  /** false は時間切れか自前の上限で途中で返した（次の tick で続ける） */
  complete: boolean;
}

export interface DedupRunOptions {
  maxRunMs?: number;
  /** 経過時間の時計。テストで差し替える */
  clock?: () => number;
}

/**
 * 重複除外の配信を進める。送るたびに messages_log（sendAndLog）を書き、進捗（送った identKey と
 * success_count）を保存する。アカウントごとに LINE プランの残りを確かめ、足りなければそのアカウントを飛ばす。
 * 1つのアカウントの失敗は failed_account_ids に入れて、ほかのアカウントを続ける。
 * 月間上限の 429（LineMonthlyLimitError）は、そのアカウントを止めて記録する（自動で送り直さない）。
 */
export async function processMultiAccountDedupBroadcast(
  ctx: JobContext,
  broadcast: BroadcastRow,
  options: DedupRunOptions = {},
): Promise<DedupRunResult> {
  const clock = options.clock ?? (() => Date.now());
  const maxRunMs = options.maxRunMs ?? DEDUP_MAX_RUN_MS;
  const startMs = clock();
  let sentAnyBatch = false;
  let yielded = false;

  const preview = await computeDedupBroadcastPreview(
    parseJsonArray(broadcast.accountIds) ?? [],
    parseJsonArray(broadcast.dedupPriority) ?? [],
    broadcast.targetTagId ?? null,
  );
  const progress = parseProgress(broadcast.dedupProgress);
  const sentSet = new Set(progress.sentIdentKeys);
  const allIdentKeys = new Set(progress.sentIdentKeys);
  const failedAccountIds: string[] = [];
  const quotaSkipped: Array<{ id: string; name: string; remaining: number; audience: number }> = [];
  const unit = broadcast.aggregationUnit ?? `bcast_${broadcast.id.slice(0, 8).replace(/[^a-zA-Z0-9_]/g, '_')}`;

  const saveProgress = async () => {
    await db
      .update(broadcasts)
      .set({ dedupProgress: JSON.stringify(progress), successCount: progress.sentIdentKeys.length })
      .where(eq(broadcasts.id, broadcast.id));
  };

  for (const accountResult of preview.perAccount) {
    if (yielded) break;
    const [account] = await db.select().from(lineAccounts).where(eq(lineAccounts.id, accountResult.accountId)).limit(1);
    if (!account || account.isActive !== 1) {
      ctx.logger.info(`[multi-account-dedup] skipping inactive/missing account ${accountResult.accountId}`);
      continue;
    }
    for (const r of accountResult.recipients) allIdentKeys.add(r.identKey);
    const remaining = accountResult.recipients.filter((r) => !sentSet.has(r.identKey));
    if (remaining.length === 0) continue;

    const client = jobClientForAccount(ctx, account);
    const shortfall = await getLinePlanQuotaShortfall(client, remaining.length);
    if (shortfall) {
      ctx.logger.error(`[multi-account-dedup] account ${account.id} skipped: plan quota insufficient`);
      failedAccountIds.push(account.id);
      quotaSkipped.push({ id: account.id, name: account.name, remaining: shortfall.remaining, audience: shortfall.audience });
      const notified = new Set(progress.quotaNotifiedAccountIds ?? []);
      if (!notified.has(account.id)) {
        await notifyQuotaAlert({
          lineAccountId: account.id,
          accountName: account.name,
          shortfall,
          source: 'pre-send',
          broadcastId: broadcast.id,
          broadcastTitle: broadcast.title,
        });
        notified.add(account.id);
        progress.quotaNotifiedAccountIds = [...notified];
        await saveProgress();
      }
      continue;
    }

    const accountContent = renderBroadcastMessageContent(broadcast.messageType, broadcast.messageContent, { liffId: account.liffId ?? null });
    const personalized = hasRecipientVariables(accountContent);
    if (!personalized) assertNoUnresolvedBroadcastVariables(accountContent);
    const batchSize = personalized ? PERSONALIZED_PUSH_BATCH_SIZE : MULTICAST_BATCH_SIZE;
    const totalBatches = Math.ceil(remaining.length / batchSize);
    const shared: Message | null = personalized ? null : buildMessage(broadcast.messageType, accountContent, broadcast.altText || undefined);

    try {
      for (let i = 0; i < remaining.length; i += batchSize) {
        const batchIndex = Math.floor(i / batchSize);
        const batch = remaining.slice(i, i + batchSize);
        // 最低 1 バッチは送って前へ進める。時間切れか自前の上限なら残りを次の tick に回す
        if (sentAnyBatch && clock() - startMs > maxRunMs) {
          yielded = true;
          break;
        }
        if (await isQuotaExceeded(ctx.now)) {
          yielded = true;
          break;
        }
        if (batchIndex > 0) await ctx.sleep(calculateStaggerDelay(remaining.length, batchIndex));

        let batchError: unknown = null;
        const delivered: DedupRecipient[] = [];
        if (personalized) {
          for (const recipient of batch) {
            try {
              const content = renderBroadcastMessageContent(broadcast.messageType, accountContent, { displayName: recipient.displayName });
              assertNoUnresolvedBroadcastVariables(content);
              const message = buildMessage(broadcast.messageType, content, broadcast.altText || undefined);
              const retryKey = await createBroadcastRetryKey(broadcast.id, 'dedup-personalized-push', recipient.friendId, broadcast.messageType, content);
              await sendAndLog(
                client,
                { type: 'push', to: { friendId: recipient.friendId, lineUserId: recipient.lineUserId }, messages: [message], retryKey, customAggregationUnits: [unit] },
                { source: 'broadcast', broadcastId: broadcast.id, lineAccountId: account.id },
              );
              delivered.push(recipient);
            } catch (error) {
              batchError = error;
              break;
            }
          }
        } else {
          const [message] = varyBatchMessages([shared!], batchIndex, totalBatches);
          const retryKey = await createBroadcastRetryKey(broadcast.id, 'dedup-multicast', account.id, ...batch.map((r) => r.identKey), JSON.stringify(message));
          await sendAndLog(
            client,
            {
              type: 'multicast',
              to: batch.map((r) => ({ friendId: r.friendId, lineUserId: r.lineUserId })),
              messages: [message!],
              retryKey,
              customAggregationUnits: [unit],
            },
            { source: 'broadcast', broadcastId: broadcast.id, lineAccountId: account.id, logMessages: [shared!] },
          );
          delivered.push(...batch);
        }

        for (const r of delivered) {
          progress.sentIdentKeys.push(r.identKey);
          sentSet.add(r.identKey);
        }
        if (delivered.length > 0) {
          await saveProgress();
          sentAnyBatch = true;
        }
        if (batchError) throw batchError;
      }
    } catch (error) {
      ctx.logger.error(`[multi-account-dedup] account ${account.id} failed:`, error);
      failedAccountIds.push(account.id);
      if (error instanceof LineMonthlyLimitError) {
        quotaSkipped.push({ id: account.id, name: account.name, remaining: 0, audience: remaining.length });
        await notifyQuotaAlert({
          lineAccountId: account.id,
          accountName: account.name,
          shortfall: { limit: 0, consumption: 0, remaining: 0, audience: 0 },
          source: 'upstream-429',
          broadcastId: broadcast.id,
          broadcastTitle: broadcast.title,
        });
      }
    }
  }

  await db
    .update(broadcasts)
    .set({ failedAccountIds: failedAccountIds.length > 0 ? JSON.stringify(failedAccountIds) : null })
    .where(eq(broadcasts.id, broadcast.id));

  let quotaSkippedSummary: string | null = null;
  if (quotaSkipped.length > 0) {
    const detail = quotaSkipped.map((a) => `${a.name || a.id} (残り${a.remaining}通 < 対象${a.audience}人)`).join('、');
    quotaSkippedSummary = `LINEプラン月間クォータ不足のため一部アカウントをスキップ: ${detail}`;
    await setBroadcastLastError(broadcast.id, quotaSkippedSummary);
  }
  const successCount = progress.sentIdentKeys.length;
  if (successCount > 0) await setBroadcastLineRequest(broadcast.id, null, unit);
  return { totalCount: allIdentKeys.size, successCount, failedAccountIds, quotaSkippedSummary, complete: !yielded };
}
