// サロン予約（?page=salon-book）。偽の API（mock/fixtures/salon.ts）を fetch に差して、選ぶ順、送る中身、失敗の表示を確かめる。
import "../happy";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createMockFetch, parseScenario } from "../../../src/ui/liff/mock";
import { routes } from "../../../src/ui/liff/mock/fixtures/salon";
import type { LiffPageContext } from "../../../src/ui/liff/session";
import SalonBooking from "../../../src/ui/liff/salon/SalonBooking";
import { click, mount, type Mounted } from "../dom";

interface Call {
  method: string;
  url: URL;
  headers: Headers;
  body: unknown;
}

let mounted: Mounted | null = null;
let calls: Call[] = [];

function install(flags: string) {
  const mock = createMockFetch(parseScenario(flags), fetch, routes);
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      window.location.href,
    );
    calls.push({
      method: init?.method ?? "GET",
      url,
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
    });
    return mock(input, init);
  });
}

function ctxFor(search = ""): LiffPageContext {
  return {
    session: {
      params: new URLSearchParams(search),
      liff: { isInClient: () => false, closeWindow: () => {} },
    },
    liffId: "liff-test",
    lineUserId: "U-test",
    profile: { userId: "U-test", displayName: "試験 利用者" },
    idToken: "token-test",
    accessToken: null,
  } as unknown as LiffPageContext;
}

async function show(search = "") {
  await act(async () => {
    mounted = mount(<SalonBooking ctx={ctxFor(search)} />);
  });
  await settle();
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

async function press(el: Element | null | undefined) {
  expect(el).toBeTruthy();
  click(el!);
  await settle();
}

const root = () => mounted!.container;
const h1 = () => root().querySelector("h1")?.textContent;
const byText = (selector: string, text: string) =>
  [...root().querySelectorAll(selector)].find((e) => e.textContent?.includes(text));

async function toDateTime() {
  await press(root().querySelector(".lc-salon-choice"));
  await press(root().querySelector(".lc-salon-choice"));
}

async function toConfirm() {
  await toDateTime();
  await press(root().querySelectorAll(".lc-salon-days button:not(:disabled)")[1]);
  await press(root().querySelector(".lc-salon-times button"));
}

beforeEach(() => {
  calls = [];
  window.scrollTo = () => {};
  install("1");
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.unstubAllGlobals();
});

describe("サロン予約", () => {
  it("メニューをカテゴリごとに出し、liffId と Bearer を付けて取る", async () => {
    await show();
    expect(h1()).toBe("メニューの選択");
    expect([...root().querySelectorAll("h2")].map((h) => h.textContent)).toEqual([
      "ヘア",
      "その他",
    ]);
    expect(root().querySelectorAll(".lc-salon-choice")).toHaveLength(3);
    expect(calls[0]!.url.pathname).toBe("/api/liff/booking/menus");
    expect(calls[0]!.url.searchParams.get("liffId")).toBe("liff-test");
    expect(calls[0]!.headers.get("Authorization")).toBe("Bearer token-test");
  });

  it("メニューが空なら空の表示、失敗なら再読み込みの手段を出す", async () => {
    install("empty");
    await show();
    expect(root().textContent).toContain("まだメニューが登録されていません");
    mounted!.unmount();
    install("fail");
    await show();
    expect(root().querySelector("[role=alert]")?.textContent).toContain(
      "メニューを読み込めませんでした",
    );
    expect(byText("button", "もう一度読み込む")).toBeTruthy();
    expect(h1()).toBe("メニューの選択");
  });

  it("メニュー、担当者、日、時刻の順に選ぶと確認へ進む", async () => {
    await show();
    await toDateTime();
    expect(h1()).toBe("日時の選択");
    const staffCall = calls.find((c) => c.url.pathname.endsWith("/staff"))!;
    expect(staffCall.url.pathname).toBe("/api/liff/booking/menus/menu-cut/staff");
    const availability = calls.find((c) => c.url.pathname.endsWith("/availability"))!;
    expect(availability.url.searchParams.get("menu_id")).toBe("menu-cut");
    expect(availability.url.searchParams.get("staff_id")).toBe("staff-1");
    const span =
      (Date.parse(availability.url.searchParams.get("to")!) -
        Date.parse(availability.url.searchParams.get("from")!)) /
      86_400_000;
    expect(span).toBe(13);
    await press(root().querySelectorAll(".lc-salon-days button:not(:disabled)")[1]);
    await press(root().querySelector(".lc-salon-times button"));
    expect(h1()).toBe("予約内容の確認");
    expect(root().textContent).toContain("カット");
    expect(root().textContent).toContain("見本 花子");
  });

  it("空きの無い日は押せず、次の週へ進める", async () => {
    await show();
    await toDateTime();
    const days = [...root().querySelectorAll<HTMLButtonElement>(".lc-salon-days button")];
    expect(days).toHaveLength(7);
    expect(days[2]!.disabled).toBe(true);
    expect((byText("button", "前の週") as HTMLButtonElement).disabled).toBe(true);
    await press(byText("button", "次の週"));
    expect((byText("button", "次の週") as HTMLButtonElement).disabled).toBe(true);
    expect((byText("button", "前の週") as HTMLButtonElement).disabled).toBe(false);
  });

  it("予約リクエストを Idempotency-Key 付きで送り、完了の画面を出す", async () => {
    await show();
    await toConfirm();
    const note = root().querySelector("textarea")!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value",
      )!.set!;
      setter.call(note, "短めで");
      note.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press(byText("button", "予約をリクエストする"));
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.url.pathname).toBe("/api/liff/booking/requests");
    expect(post.url.searchParams.get("liffId")).toBe("liff-test");
    expect(post.headers.get("Idempotency-Key")).toMatch(/^[0-9a-f-]{36}$/);
    expect(post.headers.get("Authorization")).toBe("Bearer token-test");
    expect(post.body).toMatchObject({
      menu_id: "menu-cut",
      staff_id: "staff-1",
      customer_note: "短めで",
    });
    expect((post.body as { starts_at: string }).starts_at).toMatch(
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.000Z$/,
    );
    expect(h1()).toBe("リクエストを送信しました");
    expect(byText("button", "閉じる")).toBeTruthy();
  });

  it("ご要望が空なら customer_note を送らない", async () => {
    await show();
    await toConfirm();
    await press(byText("button", "予約をリクエストする"));
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body).not.toHaveProperty("customer_note");
  });

  it("枠の重なり（409 slot_conflict）は文で伝え、日時を選び直せる", async () => {
    install("conflict");
    await show();
    await toConfirm();
    await press(byText("button", "予約をリクエストする"));
    expect(root().querySelector("[role=alert]")?.textContent).toContain(
      "他の方の予約と重なりました",
    );
    expect(h1()).toBe("予約内容の確認");
    await press(byText("button", "日時を選び直す"));
    expect(h1()).toBe("日時の選択");
  });

  it("その他の送信の失敗は、時間をおく案内を出す", async () => {
    install("fail");
    await show();
    // fail では一覧が出ないので、確認の画面だけ別に確かめる
    mounted!.unmount();
    install("1");
    await show();
    await toConfirm();
    install("fail");
    await press(byText("button", "予約をリクエストする"));
    expect(root().querySelector("[role=alert]")?.textContent).toContain(
      "時間をおいて再度お試しください",
    );
  });

  it("完了から予約履歴へ、履歴から予約画面へ行ける", async () => {
    await show();
    await toConfirm();
    await press(byText("button", "予約をリクエストする"));
    await press(byText("button", "予約履歴を見る"));
    expect(h1()).toBe("予約履歴");
    await press(byText("button", "予約画面へ"));
    expect(h1()).toBe("メニューの選択");
  });

  it("?view=history は履歴から始まり、これから・過去を切り替えられる", async () => {
    await show("view=history");
    expect(h1()).toBe("予約履歴");
    expect(calls[0]!.url.pathname).toBe("/api/liff/booking/me");
    const tabs = [...root().querySelectorAll("[role=tab]")];
    expect(tabs.map((t) => t.textContent)).toEqual(["これから2", "過去3"]);
    expect(root().textContent).toContain("確定");
    expect(root().textContent).toContain("リクエスト中");
    await press(tabs[1]);
    expect(root().textContent).toContain("キャンセル");
  });

  it("履歴が空、失敗のとき", async () => {
    install("empty");
    await show("view=history");
    expect(root().textContent).toContain("これからの予約はありません");
    mounted!.unmount();
    install("fail");
    await show("view=history");
    expect(root().querySelector("[role=alert]")?.textContent).toContain(
      "予約履歴を読み込めませんでした",
    );
  });

  it("?menu_id= はメニューを飛ばして担当者から始まり、戻ると一覧になる", async () => {
    await show("menu_id=menu-color");
    expect(h1()).toBe("担当者の選択");
    expect(calls.some((c) => c.url.pathname === "/api/liff/booking/menus/menu-color/staff")).toBe(
      true,
    );
    await press(byText("button", "メニューに戻る"));
    expect(h1()).toBe("メニューの選択");
  });

  it("?menu_id= が公開されていないメニューなら通常の一覧", async () => {
    await show("menu_id=unknown");
    expect(h1()).toBe("メニューの選択");
    expect(root().querySelectorAll(".lc-salon-choice")).toHaveLength(3);
  });

  it("空き枠の取得に失敗すると再読み込みの手段を出す", async () => {
    await show();
    await press(root().querySelector(".lc-salon-choice"));
    install("fail");
    await press(root().querySelector(".lc-salon-choice"));
    expect(h1()).toBe("日時の選択");
    expect(root().querySelector("[role=alert]")?.textContent).toContain(
      "空き枠を読み込めませんでした",
    );
    expect(byText("button", "もう一度読み込む")).toBeTruthy();
  });

  it("受付時間が未設定、カレンダー同期の失敗は理由を出す", async () => {
    install("nohours");
    await show();
    await toDateTime();
    expect(root().textContent).toContain("予約の受付時間が未設定です");
    mounted!.unmount();
    install("calendar");
    await show();
    await toDateTime();
    expect(root().textContent).toContain("いま予約枠を表示できません");
  });

  it("?mode=peek は時刻を選んでも進まず、「この時間で予約に進む」で確認へ", async () => {
    await show("mode=peek");
    await toDateTime();
    expect(h1()).toBe("空き状況の確認");
    await press(root().querySelectorAll(".lc-salon-days button:not(:disabled)")[1]);
    await press(root().querySelector(".lc-salon-times button"));
    expect(h1()).toBe("空き状況の確認");
    expect(root().querySelector(".lc-salon-peek")?.textContent).toContain("選択中");
    await press(byText("button", "この時間で予約に進む"));
    expect(h1()).toBe("予約内容の確認");
  });
});
