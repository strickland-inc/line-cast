// サロン予約の API（/api/liff/booking/*）。応答は {success, data} で包まない素の JSON、失敗は `{ error: '<code>' }`
// （src/server/booking/salon-liff.ts）なので、requestJson は使わない。
import { apiCall, bearer, withLiffId } from "../api";
import type { LiffPageContext } from "../session";

export interface MenuItem {
  id: string;
  name: string;
  category_label: string | null;
  description: string | null;
  duration_minutes: number;
  buffer_after_minutes: number;
  base_price: number;
  sort_order: number;
}

export interface StaffItem {
  id: string;
  display_name: string;
  role: string | null;
  profile_image_url: string | null;
  bio: string | null;
  is_designation_optional: number;
  price: number;
  duration_minutes: number;
}

export interface AvailabilityResponse {
  by_staff: Array<{
    staff_id: string;
    display_name: string;
    slots: Array<{ date: string; start: string; end: string }>;
    has_working_hours?: boolean;
  }>;
  calendar_sync?: Array<{
    staff_id: string;
    configured: boolean;
    ok: boolean;
    error?: "unavailable";
  }>;
}

export interface BookingHistoryItem {
  id: string;
  starts_at: string;
  status: string;
  customer_note?: string | null;
  menu_name: string;
  staff_name: string;
  profile_image_url: string | null;
}

export interface BookingHistory {
  upcoming: BookingHistoryItem[];
  past: BookingHistoryItem[];
}

export interface CreateRequestBody {
  menu_id: string;
  staff_id: string;
  /** UTC の ISO */
  starts_at: string;
  customer_note?: string;
}

export class SalonApiError extends Error {
  readonly status: number;
  /** サーバーが返した `error` のコード（`slot_conflict` など）。読めなければ null */
  readonly code: string | null;
  constructor(status: number, code: string | null) {
    super(`API ${status}${code ? ` ${code}` : ""}`);
    this.name = "SalonApiError";
    this.status = status;
    this.code = code;
  }
}

async function call<T>(ctx: LiffPageContext, path: string, init: RequestInit = {}): Promise<T> {
  const res = await apiCall(withLiffId(path, ctx.liffId), {
    ...init,
    headers: { ...bearer(ctx.idToken), ...init.headers },
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const code =
      body && typeof body === "object" && "error" in body && typeof body.error === "string"
        ? body.error
        : null;
    throw new SalonApiError(res.status, code);
  }
  return body as T;
}

export function createSalonApi(ctx: LiffPageContext) {
  return {
    menus: () => call<{ menus: MenuItem[] }>(ctx, "/api/liff/booking/menus"),
    staffOf: (menuId: string) =>
      call<{ staff: StaffItem[] }>(
        ctx,
        `/api/liff/booking/menus/${encodeURIComponent(menuId)}/staff`,
      ),
    availability: (menuId: string, staffId: string, from: string, to: string) => {
      const qs = new URLSearchParams({ menu_id: menuId, staff_id: staffId, from, to });
      return call<AvailabilityResponse>(ctx, `/api/liff/booking/availability?${qs}`);
    },
    createRequest: (body: CreateRequestBody, idempotencyKey: string) =>
      call<{ booking_id: string; status: string }>(ctx, "/api/liff/booking/requests", {
        method: "POST",
        body: JSON.stringify(body),
        headers: { "Idempotency-Key": idempotencyKey },
      }),
    me: () => call<BookingHistory>(ctx, "/api/liff/booking/me"),
  };
}

export type SalonApi = ReturnType<typeof createSalonApi>;
