// `?page=salon-book` の偽の API。応答は本物と同じく {success} で包まない素の JSON（src/server/booking/salon-liff.ts）。
// 印: `empty` 一覧と枠が空、`nohours` 受付時間が未設定、`calendar` カレンダー同期の失敗、`conflict` 送信が 409。
import type { MockRoute } from "../types";

const MENUS = [
  {
    id: "menu-cut",
    name: "カット",
    category_label: "ヘア",
    description: "丁寧なカウンセリングつきのカットです。",
    duration_minutes: 60,
    buffer_after_minutes: 10,
    base_price: 5500,
    sort_order: 1,
  },
  {
    id: "menu-color",
    name: "カラー",
    category_label: "ヘア",
    description: null,
    duration_minutes: 90,
    buffer_after_minutes: 0,
    base_price: 8800,
    sort_order: 2,
  },
  {
    id: "menu-care",
    name: "ヘッドスパ",
    category_label: null,
    description: "頭皮をほぐすケアです。",
    duration_minutes: 45,
    buffer_after_minutes: 0,
    base_price: 4400,
    sort_order: 3,
  },
];

const STAFF = [
  {
    id: "staff-1",
    display_name: "見本 花子",
    role: "スタイリスト",
    profile_image_url: null,
    bio: null,
    is_designation_optional: 0,
    price: 5500,
    duration_minutes: 60,
  },
  {
    id: "staff-2",
    display_name: "見本 太郎",
    role: "トップスタイリスト",
    profile_image_url: null,
    bio: null,
    is_designation_optional: 0,
    price: 6600,
    duration_minutes: 60,
  },
  {
    id: "staff-any",
    display_name: "指名なし",
    role: null,
    profile_image_url: null,
    bio: null,
    is_designation_optional: 1,
    price: 5500,
    duration_minutes: 60,
  },
];

const DAY_MS = 86_400_000;
const JST_OFFSET_MS = 9 * 3600_000;

function jstDate(offsetDays: number): string {
  return new Date(Date.now() + JST_OFFSET_MS + offsetDays * DAY_MS).toISOString().slice(0, 10);
}

/** 今日から 14 日。3 日目と 8 日目は空きなし、今日は午後だけ */
function slots(): Array<{ date: string; start: string; end: string }> {
  const out: Array<{ date: string; start: string; end: string }> = [];
  for (let i = 0; i < 14; i += 1) {
    if (i === 2 || i === 7) continue;
    const times =
      i === 0 ? ["15:00", "16:30"] : ["10:00", "10:30", "11:30", "13:00", "14:30", "16:00"];
    for (const start of times) out.push({ date: jstDate(i), start, end: start });
  }
  return out;
}

function at(offsetDays: number, hhmm: string): string {
  return new Date(`${jstDate(offsetDays)}T${hhmm}:00+09:00`).toISOString();
}

export const routes: MockRoute[] = [
  {
    method: "GET",
    path: /^\/api\/liff\/booking\/menus$/,
    handle: (req) => ({ body: { menus: req.scenario.has("empty") ? [] : MENUS } }),
  },
  {
    method: "GET",
    path: /^\/api\/liff\/booking\/menus\/[^/]+\/staff$/,
    handle: (req) => ({ body: { staff: req.scenario.has("empty") ? [] : STAFF } }),
  },
  {
    method: "GET",
    path: /^\/api\/liff\/booking\/availability$/,
    handle: (req) => {
      const staffId = req.url.searchParams.get("staff_id") ?? "staff-1";
      const none =
        req.scenario.has("empty") || req.scenario.has("nohours") || req.scenario.has("calendar");
      return {
        body: {
          by_staff: [
            {
              staff_id: staffId,
              display_name: "見本 花子",
              slots: none ? [] : slots(),
              has_working_hours: !req.scenario.has("nohours"),
            },
          ],
          calendar_sync: [
            {
              staff_id: staffId,
              configured: req.scenario.has("calendar"),
              ok: !req.scenario.has("calendar"),
              ...(req.scenario.has("calendar") ? { error: "unavailable" } : {}),
            },
          ],
        },
      };
    },
  },
  {
    method: "POST",
    path: /^\/api\/liff\/booking\/requests$/,
    handle: (req) =>
      req.scenario.has("conflict")
        ? { status: 409, body: { error: "slot_conflict" } }
        : { status: 201, body: { booking_id: "booking-mock-1", status: "requested" } },
  },
  {
    method: "GET",
    path: /^\/api\/liff\/booking\/me$/,
    handle: (req) => {
      if (req.scenario.has("empty")) return { body: { upcoming: [], past: [] } };
      return {
        body: {
          upcoming: [
            {
              id: "b1",
              starts_at: at(3, "10:30"),
              status: "confirmed",
              customer_note: null,
              menu_name: "カット",
              staff_name: "見本 花子",
              profile_image_url: null,
            },
            {
              id: "b2",
              starts_at: at(9, "14:00"),
              status: "requested",
              customer_note: "短めでお願いします",
              menu_name: "カラー",
              staff_name: "見本 太郎",
              profile_image_url: null,
            },
          ],
          past: [
            {
              id: "b3",
              starts_at: at(-20, "11:00"),
              status: "completed",
              menu_name: "ヘッドスパ",
              staff_name: "見本 花子",
              profile_image_url: null,
            },
            {
              id: "b4",
              starts_at: at(-40, "15:00"),
              status: "cancelled",
              menu_name: "カット",
              staff_name: "見本 太郎",
              profile_image_url: null,
            },
            {
              id: "b5",
              starts_at: at(-60, "13:00"),
              status: "rejected",
              menu_name: "カラー",
              staff_name: "見本 太郎",
              profile_image_url: null,
            },
          ],
        },
      };
    },
  },
];
