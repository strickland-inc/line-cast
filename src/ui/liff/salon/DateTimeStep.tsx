// 週のカレンダーと時刻。7 日 × 30 分の格子では 375px で 1 マスが 44px を切るので、
// 「日を選ぶ（7 つ）→ その日の時刻を選ぶ」の 2 段にする。
import { useMemo, useState } from "react";
import { Button, EmptyState, VisuallyHidden } from "../../index";
import type { LiffPageContext } from "../session";
import { createSalonApi, type AvailabilityResponse, type MenuItem, type StaffItem } from "./api";
import { addDays, formatDate, formatDateShort, jstToday, weekdayOf } from "./datetime";
import { BackButton, ErrorBlock, LoadingBlock, StepHeader, useLoad } from "./parts";

/** API が返す範囲。`from`〜`to` の差は 28 日までで、ここでは 14 日を取る */
const RANGE_DAYS = 14;
const DAYS_PER_WEEK = 7;
const WEEK_COUNT = RANGE_DAYS / DAYS_PER_WEEK;

export interface Slot {
  date: string;
  start: string;
}

export interface DateTimeStepProps {
  ctx: LiffPageContext;
  menu: MenuItem;
  staff: StaffItem;
  selected: Slot | null;
  /** 空き状況の確認モード（`?mode=peek`）。時刻を選んでも先へ進まず、「この時間で予約に進む」を出す */
  peek: boolean;
  onSelect: (slot: Slot) => void;
  onProceed: () => void;
  onBack: () => void;
}

type EmptyReason = "no_working_hours" | "calendar_unavailable" | null;

function groupByDate(data: AvailabilityResponse): {
  byDate: Record<string, string[]>;
  emptyReason: EmptyReason;
} {
  const entry = data.by_staff[0];
  const slots = entry?.slots ?? [];
  const byDate: Record<string, string[]> = {};
  for (const slot of slots) (byDate[slot.date] ??= []).push(slot.start);
  if (slots.length > 0) return { byDate, emptyReason: null };
  const sync = data.calendar_sync?.find((s) => s.staff_id === entry?.staff_id);
  if (sync?.configured && !sync.ok) return { byDate, emptyReason: "calendar_unavailable" };
  if (entry?.has_working_hours === false) return { byDate, emptyReason: "no_working_hours" };
  return { byDate, emptyReason: null };
}

function weekDates(today: string, week: number): string[] {
  return Array.from({ length: DAYS_PER_WEEK }, (_, i) => addDays(today, week * DAYS_PER_WEEK + i));
}

function firstWeekWithSlots(
  today: string,
  byDate: Record<string, string[]>,
  selected: Slot | null,
): number {
  const weeks = Array.from({ length: WEEK_COUNT }, (_, w) => w);
  // 確認から戻ったときは、選んだ枠のある週を出す（2 週目の選択が見えなくならないように）
  const withSelected = selected
    ? weeks.find((w) => weekDates(today, w).includes(selected.date))
    : undefined;
  if (withSelected !== undefined) return withSelected;
  // 今週が全部埋まっていて来週にだけ空きがあるとき、離脱されないよう空きのある週まで進めておく
  return weeks.find((w) => weekDates(today, w).some((d) => (byDate[d]?.length ?? 0) > 0)) ?? 0;
}

export default function DateTimeStep({
  ctx,
  menu,
  staff,
  selected,
  peek,
  onSelect,
  onProceed,
  onBack,
}: DateTimeStepProps) {
  const today = useMemo(() => jstToday(), []);
  const to = addDays(today, RANGE_DAYS - 1);
  const [state, reload] = useLoad(
    () => createSalonApi(ctx).availability(menu.id, staff.id, today, to),
    [ctx, menu.id, staff.id, today, to],
  );
  const [week, setWeek] = useState<number | null>(null);
  const [day, setDay] = useState<string | null>(null);

  const grouped = useMemo(() => (state.kind === "ready" ? groupByDate(state.data) : null), [state]);

  const title = peek ? "空き状況の確認" : "日時の選択";
  const lead = peek ? "時間を選ぶと、そのまま予約に進めます。" : undefined;
  const header = <StepHeader title={title} step={peek ? undefined : 3} lead={lead} />;

  if (state.kind === "error") {
    return (
      <>
        <BackButton onClick={onBack}>担当者に戻る</BackButton>
        {header}
        <ErrorBlock title="空き枠を読み込めませんでした" onRetry={reload} />
      </>
    );
  }

  if (state.kind === "loading" || !grouped) {
    return (
      <>
        <BackButton onClick={onBack}>担当者に戻る</BackButton>
        {header}
        <LoadingBlock label="空き枠を確認中" />
      </>
    );
  }
  const { byDate, emptyReason } = grouped;
  if (emptyReason && Object.keys(byDate).length === 0) {
    return (
      <>
        <BackButton onClick={onBack}>担当者に戻る</BackButton>
        {header}
        <div className="lc-liff-section">
          {emptyReason === "no_working_hours" ? (
            <EmptyState
              icon="clock"
              title="予約の受付時間が未設定です"
              description="お店の準備が整っていないため、予約枠を表示できません。お店に LINE でご連絡ください。"
            />
          ) : (
            <EmptyState
              icon="clock"
              title="いま予約枠を表示できません"
              description="お店のカレンダーとの同期に失敗しました。時間をおいて、もう一度お試しください。"
              action={
                <Button variant="secondary" icon="refresh" onClick={reload}>
                  もう一度読み込む
                </Button>
              }
            />
          )}
        </div>
      </>
    );
  }

  const currentWeek = week ?? firstWeekWithSlots(today, byDate, selected);
  const dates = weekDates(today, currentWeek);
  const hasSlots = (d: string) => (byDate[d]?.length ?? 0) > 0;
  // 週が変わったら、その週で最初に空きのある日（選んだ枠があればその日）を開く
  const activeDay =
    [day, selected?.date, ...dates].find(
      (d): d is string => Boolean(d) && dates.includes(d!) && hasSlots(d!),
    ) ?? null;
  const times = activeDay ? (byDate[activeDay] ?? []) : [];
  const picked = selected && selected.date === activeDay ? selected.start : null;

  return (
    <>
      <BackButton onClick={onBack}>担当者に戻る</BackButton>
      {header}

      <div className="lc-salon-week">
        <p className="lc-salon-week__label" aria-live="polite">
          {formatDateShort(dates[0]!)} 〜 {formatDateShort(dates[DAYS_PER_WEEK - 1]!)}
        </p>
        <Button
          variant="tertiary"
          icon="chevron-left"
          disabled={currentWeek === 0}
          onClick={() => setWeek(currentWeek - 1)}
        >
          前の週
        </Button>
        <Button
          variant="tertiary"
          iconEnd="chevron-right"
          disabled={currentWeek >= WEEK_COUNT - 1}
          onClick={() => setWeek(currentWeek + 1)}
        >
          次の週
        </Button>
      </div>

      <ul className="lc-salon-days" aria-label="日付">
        {dates.map((d) => {
          const open = hasSlots(d);
          return (
            <li key={d}>
              <button
                type="button"
                className="lc-salon-day"
                disabled={!open}
                aria-pressed={open ? d === activeDay : undefined}
                aria-current={d === today ? "date" : undefined}
                onClick={() => setDay(d)}
              >
                <span aria-hidden="true">
                  <span className="lc-salon-day__week">{weekdayOf(d)}</span>
                  <span className="lc-salon-day__num">{Number(d.slice(8))}</span>
                  <span className="lc-salon-day__state">{open ? "空き" : "なし"}</span>
                </span>
                <VisuallyHidden>
                  {formatDate(d)}、{open ? "空きあり" : "空きなし"}
                  {d === today ? "、今日" : ""}
                </VisuallyHidden>
              </button>
            </li>
          );
        })}
      </ul>

      <section className="lc-liff-section" aria-labelledby="salon-times">
        {activeDay ? (
          <>
            <h2 id="salon-times" className="lc-liff-section__title">
              {formatDate(activeDay)}の空き時間
            </h2>
            <ul className="lc-book-slots lc-salon-times">
              {times.map((time) => (
                <li key={time}>
                  <button
                    type="button"
                    className="lc-book-slot"
                    aria-pressed={picked === time}
                    onClick={() => onSelect({ date: activeDay, start: time })}
                  >
                    {time}
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <h2 id="salon-times" className="lc-liff-section__title">
              空き時間
            </h2>
            <p className="lc-liff-empty">この週に空きはありません。前後の週をご確認ください。</p>
          </>
        )}
      </section>

      {peek && selected && (
        <div className="lc-salon-peek">
          <p>
            選択中：{formatDate(selected.date)} {selected.start}
          </p>
          <Button size="lg" fullWidth onClick={onProceed}>
            この時間で予約に進む
          </Button>
        </div>
      )}
    </>
  );
}
