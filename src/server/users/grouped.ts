// アカウントをまたいで同一人物をまとめた一覧。
// 全件の集計を isolate のメモリに 5 分持つ（`refresh=1` で取り直す）。
import { db } from 'void/db';
import { rawSql } from '../mileage/raw';
import { identityKeySql, identityKindSql } from './identity';

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;
const CACHE_TTL_MS = 5 * 60 * 1000;

export interface AccountMembership {
  accountId: string;
  accountName: string;
  lineUserId: string;
  isFollowing: boolean;
  joinedAt: string;
  friendId: string;
}

export interface UnifiedUserRow {
  identityKey: string;
  identityKeyKind: 'url_token' | 'uid' | 'solo';
  displayName: string | null;
  pictureUrl: string | null;
  accounts: AccountMembership[];
  xUsername: string | null;
  emails: string[];
  phones: string[];
  lastActivityAt: string;
  isDuplicate: boolean;
}

export interface UsersGroupedOptions {
  q?: string;
  onlyDups?: boolean;
  account?: string;
  page?: number;
  pageSize?: number;
  forceRefresh?: boolean;
}

interface IdentRow {
  friend_id: string;
  line_account_id: string;
  account_name: string;
  line_user_id: string;
  display_name: string | null;
  picture_url: string | null;
  is_following: number;
  metadata: string | null;
  created_at: string;
  updated_at: string;
  ident_key: string;
  ident_kind: UnifiedUserRow['identityKeyKind'];
}

let cached: { rows: UnifiedUserRow[]; at: number } | null = null;

/** テストの間でメモリの集計を持ち越さないため */
export function resetUsersGroupedCache(): void {
  cached = null;
}

/** フォーム回答のキー名から、メールと電話らしい値を拾う（英語と日本語の名前） */
function collectContacts(data: Record<string, unknown>, emails: Set<string>, phones: Set<string>): void {
  for (const [key, value] of Object.entries(data)) {
    if (typeof value !== 'string' || !value) continue;
    const k = key.toLowerCase();
    if (k.includes('email') || k.includes('mail') || k.includes('メール')) emails.add(value);
    else if (k.includes('phone') || k.includes('tel') || k.includes('電話')) phones.add(value);
  }
}

function parseObject(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function computeAllRows(): Promise<UnifiedUserRow[]> {
  const idents = await db.all<IdentRow>(
    rawSql(`
      SELECT f.id AS friend_id, f.line_account_id, la.name AS account_name, f.line_user_id,
             f.display_name, f.picture_url, f.is_following, f.metadata, f.created_at, f.updated_at,
             (${identityKeySql('f')}) AS ident_key,
             (${identityKindSql('f')}) AS ident_kind
        FROM friends f
        JOIN line_accounts la ON la.id = f.line_account_id
       WHERE f.is_following = 1 AND la.is_active = 1`),
  );
  // 新しい回答を先に読む（同じ友だちの x_username は最新を採る）
  const submissions = await db.all<{ friend_id: string; data: string }>(
    rawSql(`
      SELECT fs.friend_id, fs.data
        FROM form_submissions fs
        JOIN friends f ON f.id = fs.friend_id
        JOIN line_accounts la ON la.id = f.line_account_id
       WHERE f.is_following = 1 AND la.is_active = 1
       ORDER BY fs.created_at DESC`),
  );
  const submissionsByFriend = new Map<string, string[]>();
  for (const s of submissions) {
    const list = submissionsByFriend.get(s.friend_id) ?? [];
    list.push(s.data);
    submissionsByFriend.set(s.friend_id, list);
  }

  const groups = new Map<string, IdentRow[]>();
  for (const row of idents) {
    const list = groups.get(row.ident_key) ?? [];
    list.push(row);
    groups.set(row.ident_key, list);
  }

  const rows: UnifiedUserRow[] = [];
  for (const [identityKey, members] of groups) {
    members.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    const head = members[0]!;
    // 同じアカウントに行が複数（ブロックして再フォローなど）なら、更新の新しい行だけを残す
    const seen = new Set<string>();
    const accounts: AccountMembership[] = [];
    for (const m of members) {
      if (seen.has(m.line_account_id)) continue;
      seen.add(m.line_account_id);
      accounts.push({
        accountId: m.line_account_id,
        accountName: m.account_name,
        lineUserId: m.line_user_id,
        isFollowing: m.is_following === 1,
        joinedAt: m.created_at,
        friendId: m.friend_id,
      });
    }

    let xUsername: string | null = null;
    const emails = new Set<string>();
    const phones = new Set<string>();
    for (const m of members) {
      const meta = parseObject(m.metadata);
      if (!xUsername && typeof meta?.x_username === 'string' && meta.x_username) xUsername = meta.x_username;
      for (const raw of submissionsByFriend.get(m.friend_id) ?? []) {
        const data = parseObject(raw);
        if (!data) continue;
        // metadata に保存しないフォームでも x_username を拾う
        if (!xUsername && typeof data.x_username === 'string' && data.x_username) xUsername = data.x_username.replace(/^@/, '');
        collectContacts(data, emails, phones);
      }
    }

    rows.push({
      identityKey,
      identityKeyKind: head.ident_kind,
      displayName: head.display_name,
      pictureUrl: head.picture_url,
      accounts,
      xUsername,
      emails: [...emails],
      phones: [...phones],
      lastActivityAt: head.updated_at,
      isDuplicate: accounts.length >= 2,
    });
  }

  // アカウントの多い人を先に、同数なら最近の人を先に
  rows.sort((a, b) => b.accounts.length - a.accounts.length || b.lastActivityAt.localeCompare(a.lastActivityAt));
  return rows;
}

function applyFilters(rows: UnifiedUserRow[], opts: UsersGroupedOptions): UnifiedUserRow[] {
  let filtered = rows;
  if (opts.onlyDups) filtered = filtered.filter((r) => r.isDuplicate);
  if (opts.account) filtered = filtered.filter((r) => r.accounts.some((a) => a.accountId === opts.account));
  if (opts.q) {
    const q = opts.q.toLowerCase();
    // 画面は x_username を `@yamada` で出すので、`@` を付けた検索も当てる
    const qNoAt = q.replace(/^@/, '');
    filtered = filtered.filter(
      (r) =>
        r.displayName?.toLowerCase().includes(q) ||
        r.xUsername?.toLowerCase().includes(qNoAt) ||
        r.identityKey.toLowerCase().startsWith(q) ||
        r.emails.some((e) => e.toLowerCase().includes(q)) ||
        r.phones.some((p) => p.includes(q)) ||
        r.accounts.some((a) => a.lineUserId.toLowerCase().includes(q)),
    );
  }
  return filtered;
}

function finiteOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

export async function computeUsersGrouped(opts: UsersGroupedOptions = {}) {
  let allRows: UnifiedUserRow[];
  if (!opts.forceRefresh && cached && Date.now() - cached.at < CACHE_TTL_MS) {
    allRows = cached.rows;
  } else {
    allRows = await computeAllRows();
    // 空の結果は持たない（設定の誤りを 5 分隠さないため）
    cached = allRows.length > 0 ? { rows: allRows, at: Date.now() } : null;
  }
  const filtered = applyFilters(allRows, opts);
  // 数でない page・pageSize は NaN のまま通さず、既定値に寄せる
  const page = Math.max(1, Math.trunc(finiteOr(opts.page, 1)));
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.trunc(finiteOr(opts.pageSize, DEFAULT_PAGE_SIZE))));
  const start = (page - 1) * pageSize;
  return {
    total: filtered.length,
    page,
    pageSize,
    rows: filtered.slice(start, start + pageSize),
    computedAt: new Date().toISOString(),
  };
}
