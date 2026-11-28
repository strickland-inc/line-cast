// `?page=salon-book`。メニュー → 担当者 → 日時 → 確認 → 完了。履歴は `/api/liff/booking/me`。
// 入口: `?view=history` は履歴から、`?mode=peek` は空き状況の確認、`?menu_id=` はメニューを飛ばして担当者から。
// 友だちの確認と `/api/liff/link` は FriendGate が済ませている。
import { useEffect, useState } from "react";
import "../../../styles/pages/liff/salon.css";
import type { LiffPageContext } from "../session";
import { LiffMain } from "../views";
import { createSalonApi, type MenuItem, type StaffItem } from "./api";
import ConfirmStep from "./ConfirmStep";
import DateTimeStep, { type Slot } from "./DateTimeStep";
import DoneStep from "./DoneStep";
import HistoryView from "./HistoryView";
import MenuStep from "./MenuStep";
import { LoadingBlock, NavigatedContext, StepHeader } from "./parts";
import StaffStep from "./StaffStep";

export interface SalonBookingProps {
  ctx: LiffPageContext;
}

type Step = "menu" | "staff" | "datetime" | "confirm" | "done";

export default function SalonBooking({ ctx }: SalonBookingProps) {
  const { params } = ctx.session;
  const [view, setView] = useState<"booking" | "history">(
    params.get("view") === "history" ? "history" : "booking",
  );
  const [peek, setPeek] = useState(params.get("mode") === "peek");
  const [step, setStep] = useState<Step>("menu");
  const [menu, setMenu] = useState<MenuItem | null>(null);
  const [staff, setStaff] = useState<StaffItem | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  // `?menu_id=` は 1 回だけ読む。戻ってメニューを選び直すときに、また同じメニューに固定されないように
  const [initialMenuId] = useState(params.get("menu_id"));
  const [resolvingMenu, setResolvingMenu] = useState(Boolean(initialMenuId) && view === "booking");

  useEffect(() => {
    if (!initialMenuId) return;
    let active = true;
    createSalonApi(ctx)
      .menus()
      .then(({ menus }) => {
        const hit = menus.find((m) => m.id === initialMenuId);
        if (active && hit) {
          setMenu(hit);
          setStep("staff");
        }
      })
      .catch(() => {
        // 解決できなければ通常のメニュー一覧へ（一覧が同じ API をもう一度呼び、失敗はそこで見せる）。
        // 指定のメニューが公開されていないときも、黙って別のメニューへ進めない
      })
      .finally(() => {
        if (active) setResolvingMenu(false);
      });
    return () => {
      active = false;
    };
  }, [ctx, initialMenuId]);

  const [navigated, setNavigated] = useState(false);
  useEffect(() => {
    if (step !== "menu" || view !== "booking") setNavigated(true);
  }, [step, view]);

  const startOver = () => {
    if (step === "done") {
      setStep("menu");
      setMenu(null);
      setStaff(null);
      setSlot(null);
    }
    setView("booking");
  };

  const proceedFromPeek = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete("mode");
    window.history.replaceState(null, "", url.toString());
    setPeek(false);
    setStep("confirm");
  };

  if (step === "done" && view === "booking") {
    return (
      <LiffMain>
        <NavigatedContext.Provider value={navigated}>
          <DoneStep ctx={ctx} onHistory={() => setView("history")} />
        </NavigatedContext.Provider>
      </LiffMain>
    );
  }

  return (
    <LiffMain>
      <NavigatedContext.Provider value={navigated}>
        {view === "history" && <HistoryView ctx={ctx} onBooking={startOver} />}
        {view === "booking" && step === "menu" && resolvingMenu && (
          <>
            <StepHeader title="メニューの選択" step={1} />
            <LoadingBlock label="メニューを確認中" />
          </>
        )}
        {view === "booking" && step === "menu" && !resolvingMenu && (
          <MenuStep
            ctx={ctx}
            onSelect={(picked) => {
              if (menu?.id !== picked.id) {
                setStaff(null);
                setSlot(null);
              }
              setMenu(picked);
              setStep("staff");
            }}
          />
        )}
        {view === "booking" && step === "staff" && menu && (
          <StaffStep
            ctx={ctx}
            menu={menu}
            onSelect={(picked) => {
              if (staff?.id !== picked.id) setSlot(null);
              setStaff(picked);
              setStep("datetime");
            }}
            onBack={() => setStep("menu")}
          />
        )}
        {view === "booking" && step === "datetime" && menu && staff && (
          <DateTimeStep
            ctx={ctx}
            menu={menu}
            staff={staff}
            selected={slot}
            peek={peek}
            onSelect={(picked) => {
              setSlot(picked);
              if (!peek) setStep("confirm");
            }}
            onProceed={proceedFromPeek}
            onBack={() => setStep("staff")}
          />
        )}
        {view === "booking" && step === "confirm" && menu && staff && slot && (
          <ConfirmStep
            ctx={ctx}
            menu={menu}
            staff={staff}
            slot={slot}
            onSubmitted={() => setStep("done")}
            onBack={() => setStep("datetime")}
          />
        )}
      </NavigatedContext.Provider>
    </LiffMain>
  );
}
