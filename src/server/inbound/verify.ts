import { accountSettings, lineAccounts } from '@schema';
import { asc, db, eq } from 'void/db';
import { env } from 'void/env';
import { setAccountSetting } from '../accounts/settings';
import { LineClient } from '../line/client';
import { verifyLineSignature } from '../line/signature';

export const BOT_USER_ID_KEY = 'bot_user_id';

const SIGNATURE_PATTERN = /^[A-Za-z0-9+/]{43}=$/;

type AccountRow = typeof lineAccounts.$inferSelect;

export interface WebhookSender {
  client: LineClient;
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
    }
  }
  return map;
}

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

export async function resolveWebhookSender(
  rawBody: string,
  signature: string,
  destination: string | null,
): Promise<WebhookSender | null> {
  const accounts = await activeAccounts();
  const unresolved: AccountRow[] = [];

  if (destination) {
    const cached = await cachedBotUserIds();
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
