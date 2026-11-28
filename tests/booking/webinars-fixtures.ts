// ウェビナーのテストのデータ。時刻は vi.setSystemTime で NOW に固定して使う。
import { sql } from 'drizzle-orm';
import { vi } from 'vite-plus/test';
import { createFriend, createLineAccount, testDb } from '../helpers';
import { mockLiffTokens } from './helpers';

/** 2026-12-01 12:00 JST */
export const NOW = new Date('2026-12-01T03:00:00Z');
export const NOW_EPOCH = Math.floor(NOW.getTime() / 1000);

export function freezeTime(at: Date = NOW): void {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(at);
}

export async function insertWebinar(values: {
  accountId: string | null;
  slug?: string;
  status?: string;
  durationSeconds?: number;
  schedule?: unknown[];
  videoPrefix?: string | null;
  tagOnAttend?: string | null;
  tagOnCtaClick?: string | null;
  title?: string;
}): Promise<{ id: string; slug: string }> {
  const id = crypto.randomUUID();
  const slug = values.slug ?? `w-${id.slice(0, 8)}`;
  const now = '2026-11-01T00:00:00.000+09:00';
  await testDb().run(sql`
    INSERT INTO webinars (id, account_id, title, slug, status, video_prefix, duration_seconds, schedule_json, cta_json,
                          tag_on_attend, tag_on_cta_click, created_at, updated_at)
    VALUES (${id}, ${values.accountId}, ${values.title ?? 'AI 活用ライブ'}, ${slug}, ${values.status ?? 'active'},
            ${values.videoPrefix ?? null}, ${values.durationSeconds ?? 1800}, ${JSON.stringify(values.schedule ?? [])}, NULL,
            ${values.tagOnAttend ?? null}, ${values.tagOnCtaClick ?? null}, ${now}, ${now})`);
  return { id, slug };
}

export const onceAt = (epoch: number) => ({ type: 'once', at: new Date(epoch * 1000).toISOString() });

/** LIFF のアカウント・友だち・ID トークン（`tok-viewer`） */
export async function liffViewer() {
  const account = await createLineAccount({ liffId: '2000000001-abcdEFGH', loginChannelId: '2000000001' });
  const friend = await createFriend({ lineAccountId: account.id, isFollowing: 1 });
  mockLiffTokens({ 'tok-viewer': friend.lineUserId });
  return { account, friend, token: 'tok-viewer' };
}

export async function count(table: string, where = '1 = 1'): Promise<number> {
  const row = await testDb().get<{ n: number }>(sql.raw(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`));
  return row?.n ?? 0;
}
