import { Button, StatusBadge, Tabs, type BadgeTone } from "../../index";
import type { LiffPageContext } from "../session";
import { createSalonApi, type BookingHistoryItem } from "./api";
import { formatStartsAt } from "./datetime";
import { Avatar, ErrorBlock, LoadingBlock, StepHeader, useLoad } from "./parts";

export interface HistoryViewProps {
  ctx: LiffPageContext;
  onBooking: () => void;
}

const STATUS: Record<string, { label: string; tone: BadgeTone }> = {
  requested: { label: "リクエスト中", tone: "warning" },
  confirmed: { label: "確定", tone: "success" },
  rejected: { label: "不可", tone: "neutral" },
  expired: { label: "期限切れ", tone: "neutral" },
  cancelled: { label: "キャンセル", tone: "neutral" },
  completed: { label: "完了", tone: "info" },
  no_show: { label: "無断キャンセル", tone: "danger" },
};

function HistoryList({ items, empty }: { items: BookingHistoryItem[]; empty: string }) {
  if (items.length === 0) return <p className="lc-liff-empty">{empty}</p>;
  return (
    <ul className="lc-salon-list">
      {items.map((item) => {
        const status = STATUS[item.status] ?? { label: item.status, tone: "neutral" as const };
        return (
          <li key={item.id} className="lc-salon-history">
            <Avatar name={item.staff_name} src={item.profile_image_url} />
            <div className="lc-salon-choice__body">
              <span className="lc-salon-choice__name">{item.menu_name}</span>
              <span className="lc-salon-choice__text">担当者：{item.staff_name}</span>
              <span className="lc-salon-choice__text">{formatStartsAt(item.starts_at)}</span>
            </div>
            <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
          </li>
        );
      })}
    </ul>
  );
}

export default function HistoryView({ ctx, onBooking }: HistoryViewProps) {
  const [state, reload] = useLoad(() => createSalonApi(ctx).me(), [ctx]);
  return (
    <>
      <StepHeader title="予約履歴" />
      {state.kind === "loading" && <LoadingBlock label="予約履歴を読み込み中" />}
      {state.kind === "error" && (
        <ErrorBlock title="予約履歴を読み込めませんでした" onRetry={reload} />
      )}
      {state.kind === "ready" && (
        <Tabs
          label="予約の種類"
          tabs={[
            {
              id: "upcoming",
              label: "これから",
              badge: state.data.upcoming.length,
              panel: <HistoryList items={state.data.upcoming} empty="これからの予約はありません" />,
            },
            {
              id: "past",
              label: "過去",
              badge: state.data.past.length,
              panel: <HistoryList items={state.data.past} empty="過去の予約はありません" />,
            },
          ]}
        />
      )}
      <p className="lc-liff-card__note">変更・キャンセルは、お店に LINE で直接ご連絡ください。</p>
      <Button variant="secondary" size="lg" fullWidth onClick={onBooking}>
        予約画面へ
      </Button>
    </>
  );
}
