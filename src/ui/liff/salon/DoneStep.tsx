import { Button, Icon } from "../../index";
import type { LiffPageContext } from "../session";

export interface DoneStepProps {
  ctx: LiffPageContext;
  onHistory: () => void;
}

export default function DoneStep({ ctx, onHistory }: DoneStepProps) {
  const close = () => {
    // LINE アプリの外では liff.closeWindow が動かないので window.close
    try {
      if (ctx.session.liff.isInClient()) {
        ctx.session.liff.closeWindow();
        return;
      }
    } catch {
      // 閉じられなければ、ブラウザの window.close に任せる
    }
    window.close();
  };
  return (
    <div className="lc-liff-card lc-liff-card--center" role="status">
      <Icon name="success" size={48} className="lc-liff-card__icon lc-liff-card__icon--success" />
      <h1 className="lc-liff-card__title">リクエストを送信しました</h1>
      <p className="lc-liff-card__text">
        お店からの返信をお待ちください。
        <br />
        確定すると LINE に通知が届きます。
      </p>
      <div className="lc-liff-card__actions">
        <Button variant="secondary" size="lg" fullWidth onClick={onHistory}>
          予約履歴を見る
        </Button>
        <Button size="lg" fullWidth onClick={close}>
          閉じる
        </Button>
      </div>
    </div>
  );
}
