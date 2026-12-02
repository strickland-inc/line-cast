import { lineAccounts } from '@schema';
import { asc, db, eq } from 'void/db';
import { INBOX_LONG_WAIT_MINUTES, INBOX_PAGE_SIZE, type InboxFilters } from '../../ui/inbox/inboxQuery';
import { listAllUnansweredRows, type UnansweredRow } from '../chats/unanswered';

export const INBOX_DISPLAY_LIMIT = 2000;

export type InboxPreview =
  | { kind: 'text'; text: string }
  | { kind: 'image'; src: string }
  | { kind: 'label'; label: string };

export interface InboxRowView {
  friendId: string;
  displayName: string | null;
  pictureUrl: string | null;
  accountId: string;
  accountName: string;
  autoReplied: boolean;
  preview: InboxPreview;
  lastIncomingAt: string;
  waitMinutes: number;
}

export interface InboxView {
  total: number;
  oldestWaitMinutes: number | null;
  byAccount: Array<{ accountId: string; accountName: string; count: number }>;
  accounts: Array<{ id: string; name: string }>;
  filters: InboxFilters;
  filteredTotal: number;
  pageCount: number;
  rows: InboxRowView[];
  capped: boolean;
  fetchedAt: string;
}

function storedTimeMs(value: string): number | null {
  const hasZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(value);
  const ms = new Date(hasZone ? value : `${value.replace(' ', 'T')}+09:00`).getTime();
  return Number.isNaN(ms) ? null : ms;
}

const SAFE_URL = /^https?:\/\//;
const PREVIEW_TEXT_LENGTH = 80;

const TYPE_LABEL: Record<string, string> = {
  sticker: 'スタンプ',
  video: '動画',
  audio: '音声',
  file: 'ファイル',
  location: '位置情報',
  flex: 'Flex メッセージ',
};

export function inboxPreview(type: string, content: string): InboxPreview {
  if (type === 'text') {
    const chars = Array.from(content);
    return { kind: 'text', text: chars.length > PREVIEW_TEXT_LENGTH ? `${chars.slice(0, PREVIEW_TEXT_LENGTH).join('')}…` : content };
  }
  if (type === 'image') {
    try {
      const data = JSON.parse(content) as { previewImageUrl?: unknown; originalContentUrl?: unknown };
      const src = [data.previewImageUrl, data.originalContentUrl].find((u): u is string => typeof u === 'string' && SAFE_URL.test(u));
      if (src) return { kind: 'image', src };
    } catch {
    }
    return { kind: 'label', label: '画像' };
  }
  return { kind: 'label', label: TYPE_LABEL[type] ?? type };
}

function toView(row: UnansweredRow, nowMs: number): InboxRowView {
  const incomingMs = storedTimeMs(row.lastIncomingAt);
  const machineMs = row.lastMachineAt ? storedTimeMs(row.lastMachineAt) : null;
  return {
    friendId: row.friendId,
    displayName: row.displayName,
    pictureUrl: row.pictureUrl,
    accountId: row.accountId,
    accountName: row.accountName,
    autoReplied: incomingMs !== null && machineMs !== null && machineMs > incomingMs,
    preview: inboxPreview(row.lastIncomingType, row.lastIncomingContent),
    lastIncomingAt: row.lastIncomingAt,
    waitMinutes: incomingMs === null ? 0 : Math.max(0, Math.floor((nowMs - incomingMs) / 60_000)),
  };
}

function jstClock(now: Date): string {
  return new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
}

export async function loadInbox(filters: InboxFilters, now: Date = new Date()): Promise<InboxView> {
  const [all, accounts] = await Promise.all([
    listAllUnansweredRows(),
    db.select({ id: lineAccounts.id, name: lineAccounts.name }).from(lineAccounts).where(eq(lineAccounts.isActive, 1)).orderBy(asc(lineAccounts.name)),
  ]);
  const nowMs = now.getTime();
  const views = all.map((row) => toView(row, nowMs));

  const counts = new Map<string, { accountName: string; count: number }>();
  for (const v of views) {
    const entry = counts.get(v.accountId);
    if (entry) entry.count++;
    else counts.set(v.accountId, { accountName: v.accountName, count: 1 });
  }
  const byAccount = [...counts.entries()]
    .map(([accountId, v]) => ({ accountId, accountName: v.accountName, count: v.count }))
    .sort((a, b) => b.count - a.count || a.accountName.localeCompare(b.accountName, 'ja'));

  const q = filters.q.toLowerCase();
  const filtered = views.filter(
    (v) =>
      (!filters.account || v.accountId === filters.account) &&
      (!filters.longWaitOnly || v.waitMinutes >= INBOX_LONG_WAIT_MINUTES) &&
      (!q || (v.displayName ?? '').toLowerCase().includes(q)),
  );
  const capped = filtered.length > INBOX_DISPLAY_LIMIT;
  const visible = capped ? filtered.slice(0, INBOX_DISPLAY_LIMIT) : filtered;
  const pageCount = Math.max(1, Math.ceil(visible.length / INBOX_PAGE_SIZE));
  const page = Math.min(filters.page, pageCount);
  return {
    total: views.length,
    oldestWaitMinutes: views.length === 0 ? null : Math.max(...views.map((v) => v.waitMinutes)),
    byAccount,
    accounts,
    filters: { ...filters, page },
    filteredTotal: filtered.length,
    pageCount,
    rows: visible.slice((page - 1) * INBOX_PAGE_SIZE, page * INBOX_PAGE_SIZE),
    capped,
    fetchedAt: jstClock(now),
  };
}
