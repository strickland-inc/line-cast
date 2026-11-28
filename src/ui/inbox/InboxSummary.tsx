// 未対応のサマリー3枚。未対応の総数、いちばん長い待ち時間、アカウント別の件数。数は絞り込みの前のもの。
import { Card, StatCard } from '../layout';
import { StatusBadge } from '../feedback';
import { formatWait } from './inboxQuery';
import type { InboxView } from '../../server/inbound/inbox-views';

export function InboxSummary({ view }: { view: Pick<InboxView, 'total' | 'oldestWaitMinutes' | 'byAccount'> }) {
  const oldest = view.oldestWaitMinutes;
  return (
    <div className="lc-inbox-summary">
      <StatCard label="未対応" value={view.total} unit="人" note={view.total === 0 ? '返事待ちの友だちはいません' : '最後の受信に、まだ人が返していません'} />
      <StatCard label="最も長い待ち時間" value={oldest === null ? '—' : formatWait(oldest)} alert={oldest !== null && oldest >= 60} note={oldest === null ? undefined : '最も古い受信からの時間'} />
      <Card title="アカウント別" headingLevel={2} className="lc-inbox-summary__accounts">
        {view.byAccount.length === 0 ? (
          <p className="lc-text-muted">未対応はありません。</p>
        ) : (
          <ul className="lc-inbox-chips" role="list">
            {view.byAccount.map((a) => (
              <li key={a.accountId}>
                <StatusBadge tone="info" icon="inbox">
                  {a.accountName} {a.count}人
                </StatusBadge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
