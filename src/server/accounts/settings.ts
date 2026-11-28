// account_settings のキー値。
// 値は JSON の文字列で入る。全体の設定は line_account_id を `__global__` にして持つ。
import { accountSettings, friends } from '@schema';
import { and, db, eq, inArray } from 'void/db';
import { ApiError } from '../http';
import { jstNow } from '../time';

export const GLOBAL_ACCOUNT_ID = '__global__';
export const TEST_RECIPIENTS_KEY = 'test_recipients';
export const LINK_BASE_URL_KEY = 'link_base_url';
export const TRACKED_LINK_BASE_URL_KEY = 'tracked_link_base_url';

export type UrlSettingKey = typeof LINK_BASE_URL_KEY | typeof TRACKED_LINK_BASE_URL_KEY;

/** 生の値（JSON の文字列）。無ければ null */
export async function getAccountSetting(lineAccountId: string, key: string): Promise<string | null> {
  const [row] = await db
    .select({ value: accountSettings.value })
    .from(accountSettings)
    .where(and(eq(accountSettings.lineAccountId, lineAccountId), eq(accountSettings.key, key)))
    .limit(1);
  return row?.value ?? null;
}

/** 生の値を UPSERT する（UNIQUE(line_account_id, key)） */
export async function setAccountSetting(lineAccountId: string, key: string, value: string): Promise<void> {
  const now = jstNow();
  await db
    .insert(accountSettings)
    .values({ id: crypto.randomUUID(), lineAccountId, key, value, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({
      target: [accountSettings.lineAccountId, accountSettings.key],
      set: { value, updatedAt: now },
    });
}

export async function deleteAccountSetting(lineAccountId: string, key: string): Promise<void> {
  await db
    .delete(accountSettings)
    .where(and(eq(accountSettings.lineAccountId, lineAccountId), eq(accountSettings.key, key)));
}

// ─── URL の設定（短縮リンクと計測リンクのベース URL） ────────────────────────

/** 保存した URL（末尾の `/` なし）。無いか読めなければ null */
export async function getUrlSetting(key: UrlSettingKey, lineAccountId = GLOBAL_ACCOUNT_ID): Promise<string | null> {
  const raw = await getAccountSetting(lineAccountId, key);
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

/**
 * URL の設定を保存する。空文字なら消す。`https://` で始まらなければ 400。
 * 末尾の `/` は1つだけ外す。
 */
export async function setUrlSetting(key: UrlSettingKey, value: string, lineAccountId = GLOBAL_ACCOUNT_ID): Promise<void> {
  const trimmed = value.trim();
  if (trimmed === '') {
    await deleteAccountSetting(lineAccountId, key);
    return;
  }
  if (!trimmed.startsWith('https://')) throw new ApiError(400, `${key} must start with https://`);
  await setAccountSetting(lineAccountId, key, JSON.stringify(trimmed.replace(/\/$/, '')));
}

/**
 * アフィリエイトのリンクのベース URL。設定が無ければ `<WORKER_URL>/r`。
 * WORKER_URL も無ければ投げる（壊れた URL を配らない）。
 */
export async function resolveLinkBaseUrl(workerUrl: string | undefined): Promise<string> {
  const stored = await getUrlSetting(LINK_BASE_URL_KEY);
  if (stored) return stored;
  const base = workerUrl?.trim();
  if (!base) throw new Error('WORKER_URL is not configured; cannot resolve affiliate link base URL');
  return `${base.replace(/\/$/, '')}/r`;
}

/** 計測リンク `/t/<code>` のベース URL。設定が無ければ fallback（Worker の URL） */
export async function resolveTrackedLinkBaseUrl(fallback: string): Promise<string> {
  return (await getUrlSetting(TRACKED_LINK_BASE_URL_KEY)) ?? fallback.replace(/\/$/, '');
}

// ─── テスト送信先 ───────────────────────────────────────────────────────────

export interface TestRecipient {
  id: string;
  displayName: string | null;
  pictureUrl: string | null;
}

/** 保存した friendId の配列。壊れた値は空として扱う */
export async function getTestRecipientIds(lineAccountId: string): Promise<string[]> {
  const raw = await getAccountSetting(lineAccountId, TEST_RECIPIENTS_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export async function listTestRecipients(lineAccountId: string): Promise<TestRecipient[]> {
  const ids = await getTestRecipientIds(lineAccountId);
  if (ids.length === 0) return [];
  const rows: TestRecipient[] = [];
  // D1 の bind は 1 文 100 個まで
  for (let i = 0; i < ids.length; i += 90) {
    rows.push(
      ...(await db
        .select({ id: friends.id, displayName: friends.displayName, pictureUrl: friends.pictureUrl })
        .from(friends)
        .where(inArray(friends.id, ids.slice(i, i + 90)))),
    );
  }
  return rows;
}

export async function saveTestRecipients(lineAccountId: string, friendIds: string[]): Promise<void> {
  await setAccountSetting(lineAccountId, TEST_RECIPIENTS_KEY, JSON.stringify(friendIds));
}
