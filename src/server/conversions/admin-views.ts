// /admin/conversions の読み取り。CV ポイントの定義は全アカウント共通、集計は選択中のアカウントの友だちの CV だけを数える。
import { sql, db, type SQL } from 'void/db';

export interface ConversionReportRow {
  conversionPointId: string;
  conversionPointName: string;
  eventType: string;
  totalCount: number;
  totalValue: number;
}

/** 期間の選択肢（query の `period`）。全期間が既定 */
export const CONVERSION_PERIODS = ['all', '7d', '30d', '90d'] as const;
export type ConversionPeriod = (typeof CONVERSION_PERIODS)[number];

export function parseConversionPeriod(raw: string | undefined): ConversionPeriod {
  return (CONVERSION_PERIODS as readonly string[]).includes(raw ?? '') ? (raw as ConversionPeriod) : 'all';
}

/** 期間の始まり（JST の `YYYY-MM-DDTHH:MM:SS`）。全期間は null */
export function periodStart(period: ConversionPeriod, now: Date = new Date()): string | null {
  if (period === 'all') return null;
  const days = Number(period.replace('d', ''));
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000 - days * 24 * 60 * 60 * 1000);
  return jst.toISOString().slice(0, 19);
}

/**
 * CV ポイントごとの件数と売上。`getConversionReport` と同じ数え方（CV の行だけ金額を足す）で、
 * 友だちの line_account_id で絞る。CV が0件のポイントも 0 で出す。
 */
export async function conversionReportForAccount(lineAccountId: string | null, since: string | null): Promise<ConversionReportRow[]> {
  const on: SQL[] = [];
  if (since) on.push(sql` AND ce.created_at >= ${since}`);
  if (lineAccountId) on.push(sql` AND ce.friend_id IN (SELECT id FROM friends WHERE line_account_id = ${lineAccountId})`);
  const rows = await db.all<{
    conversion_point_id: string;
    conversion_point_name: string;
    event_type: string;
    total_count: number;
    total_value: number;
  }>(sql`
    SELECT cp.id AS conversion_point_id, cp.name AS conversion_point_name, cp.event_type,
           COUNT(ce.id) AS total_count,
           COALESCE(SUM(CASE WHEN ce.id IS NOT NULL THEN cp.value END), 0) AS total_value
      FROM conversion_points cp
      LEFT JOIN conversion_events ce ON ce.conversion_point_id = cp.id${on.length ? sql.join(on) : sql``}
     GROUP BY cp.id
     ORDER BY total_count DESC, cp.created_at DESC`);
  return rows.map((r) => ({
    conversionPointId: r.conversion_point_id,
    conversionPointName: r.conversion_point_name,
    eventType: r.event_type,
    totalCount: Number(r.total_count),
    totalValue: Number(r.total_value),
  }));
}
