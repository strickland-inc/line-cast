import { Button, Icon } from '../../index';
import { LiffMain } from '../views';
import { ScreenTitle } from './ScreenTitle';

export function BookingDoneScreen({ status, onGoHistory }: { status: string; onGoHistory: () => void }) {
  const pending = status === 'requested';
  return (
    <LiffMain>
      <div className="lc-liff-card lc-liff-card--center" role="status">
        <Icon name={pending ? 'clock' : 'success'} size={48} className="lc-liff-card__icon lc-liff-card__icon--success" />
        <ScreenTitle focus className="lc-liff-card__title">
          {pending ? '受付しました' : '予約が確定しました'}
        </ScreenTitle>
        <p className="lc-liff-card__text">
          {pending ? '運営の承認をお待ちください。承認されると LINE でお知らせします。' : '予約が確定しました。LINE で詳細をお送りしました。'}
        </p>
        <div className="lc-liff-card__actions">
          <Button size="lg" fullWidth onClick={onGoHistory}>
            予約履歴を見る
          </Button>
        </div>
      </div>
    </LiffMain>
  );
}
