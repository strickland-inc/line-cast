// 流入の集計（`GET /api/analytics/ref-summary`、`GET /api/analytics/ref/:refCode`）と `POST /api/links/wrap`。
import { entryRoutes } from '@schema';
import { db, eq, sql } from 'void/db';
import { env } from 'void/env';
import { ApiError } from '../http';

export interface RefSummary {
  routes: Array<{ refCode: string; name: string | null; friendCount: number; clickCount: number; latestAt: string | null }>;
  totalFriends: number;
  friendsWithRef: number;
  friendsWithoutRef: number;
}

/**
 * ref ごとの友だち数とクリック数。friends を起点にするので entry_routes に無い ref も出る。
 * clickCount はその ref で友だちになった人の ref_tracking の行数。
 */
export async function refSummary(lineAccountId: string | undefined): Promise<RefSummary> {
  const accountFilter = lineAccountId ? sql`AND f.line_account_id = ${lineAccountId}` : sql``;
  const rows = await db.all<{ ref_code: string; name: string | null; friend_count: number; click_count: number; latest_at: string | null }>(sql`
    SELECT f.ref_code, er.name AS name, COUNT(DISTINCT f.id) AS friend_count, COUNT(DISTINCT rt.id) AS click_count, MAX(f.created_at) AS latest_at
      FROM friends f
      LEFT JOIN entry_routes er ON er.ref_code = f.ref_code
      LEFT JOIN ref_tracking rt ON rt.ref_code = f.ref_code AND rt.friend_id = f.id
     WHERE f.ref_code IS NOT NULL AND f.ref_code != '' ${accountFilter}
     GROUP BY f.ref_code, er.name
     ORDER BY friend_count DESC`);
  const total = await db.get<{ count: number }>(
    lineAccountId ? sql`SELECT COUNT(*) AS count FROM friends WHERE line_account_id = ${lineAccountId}` : sql`SELECT COUNT(*) AS count FROM friends`,
  );
  const withRef = await db.get<{ count: number }>(sql`
    SELECT COUNT(*) AS count FROM friends WHERE ref_code IS NOT NULL AND ref_code != '' ${lineAccountId ? sql`AND line_account_id = ${lineAccountId}` : sql``}`);
  const totalFriends = total?.count ?? 0;
  const friendsWithRef = withRef?.count ?? 0;
  return {
    routes: rows.map((r) => ({ refCode: r.ref_code, name: r.name, friendCount: r.friend_count, clickCount: r.click_count, latestAt: r.latest_at })),
    totalFriends,
    friendsWithRef,
    friendsWithoutRef: totalFriends - friendsWithRef,
  };
}

/**
 * 1つの ref の友だち。未登録の ref でも 404 にしない（name が null）。
 * ref_tracking を LEFT JOIN するので、同じ友だちがクリックの回数だけ並ぶ。
 */
export async function refDetail(
  refCode: string,
  lineAccountId: string | undefined,
): Promise<{ refCode: string; name: string | null; friends: Array<{ id: string; displayName: string | null; trackedAt: string | null }> }> {
  const [route] = await db.select({ refCode: entryRoutes.refCode, name: entryRoutes.name }).from(entryRoutes).where(eq(entryRoutes.refCode, refCode)).limit(1);
  const rows = await db.all<{ id: string; display_name: string | null; tracked_at: string | null }>(sql`
    SELECT f.id, f.display_name, rt.created_at AS tracked_at
      FROM friends f
      LEFT JOIN ref_tracking rt ON f.id = rt.friend_id AND rt.ref_code = ${refCode}
     WHERE f.ref_code = ${refCode} ${lineAccountId ? sql`AND f.line_account_id = ${lineAccountId}` : sql``}
     ORDER BY rt.created_at DESC`);
  return {
    refCode: route?.refCode ?? refCode,
    name: route?.name ?? null,
    friends: rows.map((r) => ({ id: r.id, displayName: r.display_name, trackedAt: r.tracked_at })),
  };
}

/** `<LIFF_URL>?redirect=<url>&ref=<ref>`。url の中身は検査しない（LIFF の側で safeRedirectTarget を通す） */
export function wrapLink(url: string, ref: string | undefined): string {
  const liffUrl = env.LIFF_URL;
  if (!liffUrl) throw new ApiError(500, 'LIFF_URL not configured');
  const params = new URLSearchParams({ redirect: url });
  if (ref) params.set('ref', ref);
  return `${liffUrl}?${params.toString()}`;
}
