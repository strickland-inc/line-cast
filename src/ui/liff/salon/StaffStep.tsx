import { EmptyState } from "../../index";
import type { LiffPageContext } from "../session";
import { createSalonApi, type MenuItem, type StaffItem } from "./api";
import { formatYen } from "./datetime";
import { Avatar, BackButton, ErrorBlock, LoadingBlock, StepHeader, useLoad } from "./parts";

export interface StaffStepProps {
  ctx: LiffPageContext;
  menu: MenuItem;
  onSelect: (staff: StaffItem) => void;
  onBack: () => void;
}

export default function StaffStep({ ctx, menu, onSelect, onBack }: StaffStepProps) {
  const [state, reload] = useLoad(() => createSalonApi(ctx).staffOf(menu.id), [ctx, menu.id]);
  return (
    <>
      <BackButton onClick={onBack}>メニューに戻る</BackButton>
      <StepHeader title="担当者の選択" step={2} lead={`メニュー：${menu.name}`} />
      {state.kind === "loading" && <LoadingBlock label="担当者を読み込み中" />}
      {state.kind === "error" && (
        <ErrorBlock title="担当者を読み込めませんでした" onRetry={reload} />
      )}
      {state.kind === "ready" && state.data.staff.length === 0 && (
        <div className="lc-liff-section">
          <EmptyState
            title="このメニューを担当できる人がいません"
            description="ほかのメニューを選んでください。"
          />
        </div>
      )}
      {state.kind === "ready" && state.data.staff.length > 0 && (
        <ul className="lc-salon-list">
          {state.data.staff.map((staff) => {
            const optional = Boolean(staff.is_designation_optional);
            return (
              <li key={staff.id}>
                <button type="button" className="lc-salon-choice" onClick={() => onSelect(staff)}>
                  <Avatar
                    name={staff.display_name}
                    src={staff.profile_image_url}
                    label={optional ? "指" : undefined}
                  />
                  <span className="lc-salon-choice__body">
                    <span className="lc-salon-choice__name">{staff.display_name}</span>
                    {staff.role && <span className="lc-salon-choice__text">{staff.role}</span>}
                    {optional && <span className="lc-salon-choice__text">指名なしの枠</span>}
                    <span className="lc-salon-choice__text">所要 {staff.duration_minutes}分</span>
                  </span>
                  <span className="lc-salon-choice__price">
                    {formatYen(staff.price)}
                    {staff.price !== menu.base_price && "〜"}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
