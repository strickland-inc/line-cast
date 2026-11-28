// webhook の送り主のアカウントを決め、そのアカウントのシークレットで署名を確かめる。
//
// 署名が通ったシークレットではなく、本文の `destination` でアカウントを決める（どのシークレットで通ったかで決めると、アカウントを取り違えうる）。
// 順序:
// 1. 本文の `destination`（bot の userId）から、有効な line_accounts の行を引く。
//    bot の userId は account_settings のキー `bot_user_id` に覚え、無ければ LINE の `GET /v2/bot/info` で取って覚える
// 2. 引けたら、その行の channel_secret だけで確かめる。通らなければ拒む（ほかの行へ逃げない）
// 3. 引けなければ env の LINE_CHANNEL_SECRET で確かめる（line_accounts に行が無い配備の既定のアカウント）。
//    同じシークレットの有効な行があれば、その行として扱う
// 4. bot の userId を取れなかった行（LINE が一時的に答えないなど）があれば、その行のシークレットでも確かめる
import { accountSettings, lineAccounts } from '@schema';
import { asc, db, eq } from 'void/db';
import { env } from 'void/env';
import { setAccountSetting } from '../accounts/settings';
import { LineClient } from '../line/client';
import { verifyLineSignature } from '../line/signature';

export const BOT_USER_ID_KEY = 'bot_user_id';

/** LINE の署名は HMAC-SHA256 の base64 なので 44 文字 */
const SIGNATURE_PATTERN = /^[A-Za-z0-9+/]{43}=$/;

type AccountRow = typeof lineAccounts.$inferSelect;

export interface WebhookSender {
  client: LineClient;
  /** 受けたアカウント。env のアカウントで受けたときは null */
  lineAccountId: string | null;
}

export function isWellFormedSignature(signature: string | null | undefined): signature is string {
  return !!signature && SIGNATURE_PATTERN.test(signature);
}

async function activeAccounts(): Promise<AccountRow[]> {
  return db
    .select()
    .from(lineAccounts)
    .where(eq(lineAccounts.isActive, 1))
    .orderBy(asc(lineAccounts.displayOrder), asc(lineAccounts.createdAt));
}

/** 覚えている bot の userId（line_account_id → userId）。1 回の問い合わせで全部読む */
async function cachedBotUserIds(): Promise<Map<string, string>> {
  const rows = await db
    .select({ lineAccountId: accountSettings.lineAccountId, value: accountSettings.value })
    .from(accountSettings)
    .where(eq(accountSettings.key, BOT_USER_ID_KEY));
  const map = new Map<string, string>();
  for (const row of rows) {
    try {
      const value: unknown = JSON.parse(row.value);
      if (typeof value === 'string' && value) map.set(row.lineAccountId, value);
    } catch {
      // 壊れた値は覚えていないものとして扱い、LINE に聞き直す
    }
  }
  return map;
}

/** bot の userId。覚えていなければ LINE に聞いて覚える。聞けなければ null */
async function botUserIdOf(account: AccountRow, cached: Map<string, string>): Promise<string | null> {
  const known = cached.get(account.id);
  if (known) return known;
  if (!account.channelAccessToken?.trim()) return null;
  try {
    const info = await new LineClient(account.channelAccessToken).getBotInfo();
    if (!info?.userId) return null;
    await setAccountSetting(account.id, BOT_USER_ID_KEY, JSON.stringify(info.userId));
    return info.userId;
  } catch (error) {
    console.error(`[webhook] bot info lookup failed for account ${account.id}`, error);
    return null;
  }
}

function senderFor(account: AccountRow): WebhookSender {
  return { client: new LineClient(account.channelAccessToken), lineAccountId: account.id };
}

/**
 * 送り主のアカウントを決めて署名を確かめる。通らなければ null（ルートが 401 を返す）。
 * `rawBody` は JSON.parse する前の、受け取ったままの文字列。
 */
export async function resolveWebhookSender(
  rawBody: string,
  signature: string,
  destination: string | null,
): Promise<WebhookSender | null> {
  const accounts = await activeAccounts();
  const unresolved: AccountRow[] = [];

  if (destination) {
    const cached = await cachedBotUserIds();
    // 覚えている値で当たれば LINE に聞かない。当たらなければ、覚えていない行だけを聞く
    const known = accounts.find((account) => cached.get(account.id) === destination);
    const ids = known
      ? [{ account: known, botUserId: destination }]
      : await Promise.all(accounts.map(async (account) => ({ account, botUserId: await botUserIdOf(account, cached) })));
    const matched = ids.find((entry) => entry.botUserId === destination)?.account;
    if (matched) {
      return (await verifyLineSignature(matched.channelSecret, rawBody, signature)) ? senderFor(matched) : null;
    }
    for (const entry of ids) if (!entry.botUserId) unresolved.push(entry.account);
  }

  const envSecret = env.LINE_CHANNEL_SECRET;
  if (envSecret && (await verifyLineSignature(envSecret, rawBody, signature))) {
    const registered = accounts.find((account) => account.channelSecret === envSecret);
    if (registered) return senderFor(registered);
    return { client: new LineClient(env.LINE_CHANNEL_ACCESS_TOKEN), lineAccountId: null };
  }

  for (const account of destination ? unresolved : accounts) {
    if (account.channelSecret === envSecret) continue;
    if (await verifyLineSignature(account.channelSecret, rawBody, signature)) return senderFor(account);
  }
  return null;
}
