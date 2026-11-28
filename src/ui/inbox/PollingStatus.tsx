// 自動更新が止まっているときだけ出す。止まった理由を文で書き、「再開」で動かし直す。
import { Button } from '../Button';
import { Icon } from '../Icon';
import type { InboxPollingState } from './useInboxPolling';

const REASON: Record<Exclude<InboxPollingState, 'running'>, string> = {
  hidden: '画面が非表示のため、最新の状態を取りに行っていません。',
  idle: '5分間操作がなかったため、最新の状態を取りに行っていません。',
};

export function PollingStatus({ state, onResume }: { state: InboxPollingState; onResume: () => void }) {
  if (state === 'running') return null;
  return (
    <div className="lc-inbox-paused" role="status">
      <Icon name="pause" size={24} className="lc-inbox-paused__icon" />
      <p className="lc-inbox-paused__text">
        <strong>自動更新を一時停止中</strong>
        <span>{REASON[state]}</span>
      </p>
      <Button variant="secondary" size="sm" icon="refresh" onClick={onResume}>
        再開
      </Button>
    </div>
  );
}
