import { events, lineAccounts, tags } from '@schema';
import { and, asc, db, eq, isNull, sql } from 'void/db';
import { listLineAccountRows } from '../accounts/line-accounts';
import { getStoredInsight } from './insights';
import { listBroadcasts, serializeBroadcast, type SerializedBroadcast } from './repo';

export type StoredInsight = NonNullable<Awaited<ReturnType<typeof getStoredInsight>>>;

export interface BroadcastListItem extends SerializedBroadcast {
  insight: StoredInsight | null;
}

export async function listBroadcastItems(lineAccountId: string | null): Promise<BroadcastListItem[]> {
  const rows = (await listBroadcasts(lineAccountId ?? undefined)).map(serializeBroadcast);
  return Promise.all(rows.map(async (row) => ({ ...row, insight: row.status === 'sent' ? await getStoredInsight(row.id) : null })));
}

export interface PublishedEvent {
  id: string;
  name: string;
}

export async function listPublishedEvents(lineAccountId: string): Promise<PublishedEvent[]> {
  return db
    .select({ id: events.id, name: events.name })
    .from(events)
    .where(
      and(
        isNull(events.deletedAt),
        eq(events.isPublished, 1),
        sql`((${events.targetType} = 'single' AND ${events.lineAccountId} = ${lineAccountId})
          OR (${events.targetType} = 'multi-account-dedup' AND EXISTS (SELECT 1 FROM json_each(${events.accountIds}) WHERE value = ${lineAccountId})))`,
      ),
    )
    .orderBy(asc(events.sortOrder), asc(events.name));
}

export interface AccountOption {
  id: string;
  name: string;
}

export async function listActiveAccountOptions(): Promise<AccountOption[]> {
  return (await listLineAccountRows()).filter((row) => row.isActive === 1).map((row) => ({ id: row.id, name: row.name }));
}

export async function accountNames(ids: string[]): Promise<Record<string, string>> {
  if (ids.length === 0) return {};
  const rows = await db.select({ id: lineAccounts.id, name: lineAccounts.name }).from(lineAccounts);
  return Object.fromEntries(rows.filter((row) => ids.includes(row.id)).map((row) => [row.id, row.name]));
}

export async function tagNames(): Promise<Array<{ id: string; name: string }>> {
  return db.select({ id: tags.id, name: tags.name }).from(tags).orderBy(asc(tags.name));
}

const KNOWN: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
  [/Unsupported broadcast variables: (.+)/, (m) => `使えない差し込み変数があります（${m[1]}）。使えるのは {{name}} と {{liff_id}} などです。`],
  [/Cannot personalize broadcast: (\d+) recipient/, (m) => `表示名の無い友だちが ${m[1]} 人いるため、{{name}} を使った配信は送れません。`],
  [/segmentConditions is required/, () => '対象がセグメントの配信には、セグメント条件が必要です。'],
  [/Broadcast has no line_account_id/, () => 'この配信には送信元の LINE アカウントがありません。'],
  [/No test recipients configured/, () => 'テスト送信先が設定されていません。アカウント設定で登録してください。'],
  [/Only draft broadcasts can be test-sent/, () => '下書きの配信だけテスト送信できます。'],
  [/Idempotency-Key was already used/, () => 'この画面で作った配信がすでに登録されています。内容を変えるときは、画面を開き直してください。'],
  [/Idempotency-Key must be a UUID/, () => '作成の識別子が正しくありません。画面を開き直してください。'],
  [/line_plan_quota_insufficient/, () => 'LINE の契約プランの配信可能数が足りません。'],
  [/Broadcast has not been sent yet/, () => '送信が終わった配信だけインサイトを取得できます。'],
  [/No line_request_id or aggregation_unit/, () => 'この配信には LINE の集計に使う情報が無いため、インサイトを取得できません。'],
  [/All account insight fetches failed/, () => 'LINE からインサイトを取得できませんでした。しばらくしてから、もう一度お試しください。'],
  [/LINE account not found/, () => '送信元の LINE アカウントが見つかりません。'],
  [/targetTagId is required/, () => 'タグを選んでください。'],
];

export function broadcastErrorMessage(message: string): string | null {
  for (const [pattern, text] of KNOWN) {
    const m = message.match(pattern);
    if (m) return text(m);
  }
  return null;
}
