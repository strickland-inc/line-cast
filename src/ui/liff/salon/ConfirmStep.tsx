import { useState } from "react";
import { Button, Notification, Textarea } from "../../index";
import type { LiffPageContext } from "../session";
import { createSalonApi, SalonApiError, type MenuItem, type StaffItem } from "./api";
import { formatDate, formatYen, jstStartsAtIso } from "./datetime";
import { BackButton, StepHeader } from "./parts";
import type { Slot } from "./DateTimeStep";

export interface ConfirmStepProps {
  ctx: LiffPageContext;
  menu: MenuItem;
  staff: StaffItem;
  slot: Slot;
  onSubmitted: () => void;
  onBack: () => void;
}

/** 日時を選び直せば直る失敗か（枠が埋まった、過ぎた） */
function submitErrorMessage(err: unknown): { message: string; reselect: boolean } {
  if (err instanceof SalonApiError) {
    if (err.status === 409 && err.code === "slot_conflict") {
      return {
        message: "この時間枠は他の方の予約と重なりました。日時を選び直してください。",
        reselect: true,
      };
    }
    if (err.code === "slot_not_available" || err.code === "past_datetime") {
      return {
        message: "この時間は予約できなくなりました。日時を選び直してください。",
        reselect: true,
      };
    }
  }
  return {
    message: "予約リクエストの送信に失敗しました。時間をおいて再度お試しください。",
    reselect: false,
  };
}

export default function ConfirmStep({
  ctx,
  menu,
  staff,
  slot,
  onSubmitted,
  onBack,
}: ConfirmStepProps) {
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<{ message: string; reselect: boolean } | null>(null);
  // 同じ画面での再送は同じキーにして、サーバーが 5 分間は二重に作らないようにする
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const submit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await createSalonApi(ctx).createRequest(
        {
          menu_id: menu.id,
          staff_id: staff.id,
          starts_at: jstStartsAtIso(slot.date, slot.start),
          customer_note: note || undefined,
        },
        idempotencyKey,
      );
      onSubmitted();
    } catch (err) {
      setError(submitErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <BackButton onClick={onBack}>日時に戻る</BackButton>
      <StepHeader title="予約内容の確認" step={4} />
      <section className="lc-liff-section" aria-label="予約内容">
        <dl className="lc-liff-dl">
          <div>
            <dt>メニュー</dt>
            <dd>{menu.name}</dd>
          </div>
          <div>
            <dt>担当者</dt>
            <dd>{staff.display_name}</dd>
          </div>
          <div>
            <dt>日時</dt>
            <dd>
              {formatDate(slot.date)} {slot.start}
            </dd>
          </div>
          <div>
            <dt>所要時間</dt>
            <dd>{staff.duration_minutes}分</dd>
          </div>
          <div>
            <dt>料金</dt>
            <dd>{formatYen(staff.price)}</dd>
          </div>
        </dl>
      </section>
      <Textarea
        label="ご要望（任意）"
        hint="髪型の希望、アレルギーなど"
        rows={3}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      {error && (
        <Notification
          type="error"
          title="予約リクエストを送れませんでした"
          actions={
            error.reselect ? (
              <Button variant="secondary" onClick={onBack}>
                日時を選び直す
              </Button>
            ) : undefined
          }
        >
          {error.message}
        </Notification>
      )}
      <Button size="lg" fullWidth loading={submitting} loadingText="送信中" onClick={submit}>
        予約をリクエストする
      </Button>
      <p className="lc-liff-card__note">お店が確定すると、LINE に通知が届きます。</p>
    </>
  );
}
