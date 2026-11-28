// マイルの残高、獲得できる機会、履歴（`GET /api/liff/mileage/me` の中身）
import { Icon, StatusBadge } from '../../index';
import type { MileageHistoryItem, MileageOpportunity, MileageWalletData } from './api';

export function formatMileageDate(value: string): string {
  const parsed = new Date(value.includes('T') ? value : value.replace(' ', 'T'));
  if (Number.isNaN(parsed.getTime())) return value.slice(0, 10).replaceAll('-', '/');
  return new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(parsed);
}

const SOURCE_LABELS: Record<string, string> = {
  webinar: 'ウェビナー',
  instagram: 'Instagram',
  line: 'LINE',
  line_relationship: 'LINE継続',
  booking: '予約',
  form: 'フォーム',
  stripe: '購入',
  tag: 'タグ',
  tag_referral: '紹介',
  affiliate: '紹介',
  admin: '運営',
};

export function mileageSourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source;
}

const n = (value: number) => value.toLocaleString();

export function MileageSummaryCard({ wallet }: { wallet: MileageWalletData }) {
  const { mileage, insights } = wallet;
  return (
    <section className="lc-liff-section lc-aff-wallet" aria-labelledby="aff-wallet">
      <h2 id="aff-wallet" className="lc-liff-section__title">
        {mileage.programName}
      </h2>
      <p className="lc-aff-wallet__balance">
        <strong>{n(mileage.available)}</strong>
        <span> mile</span>
      </p>
      <p className="lc-aff-muted">現在利用できるマイル{mileage.pending > 0 && `（確定待ち ${n(mileage.pending)} mile）`}</p>
      <dl className="lc-aff-stats">
        <div>
          <dt>累計獲得</dt>
          <dd>{n(mileage.lifetimeEarned)}</dd>
        </div>
        <div>
          <dt>紹介で獲得</dt>
          <dd>{n(insights.referralMiles)}</dd>
        </div>
        <div>
          <dt>利用済み</dt>
          <dd>{n(mileage.spent)}</dd>
        </div>
        <div>
          <dt>良質な紹介</dt>
          <dd>{n(insights.qualityReferralCount)}人</dd>
        </div>
      </dl>
      {insights.accountCount > 1 && <p className="lc-aff-muted">{insights.accountCount}個の LINE 公式アカウントで貯めたマイルを合算しています</p>}
    </section>
  );
}

function accountReward(item: MileageOpportunity): string {
  if (!item.completed) return `+${n(item.rewardMiles)} mile`;
  if (item.mileageStatus === 'credited') return `加算済み +${n(item.creditedMiles ?? item.rewardMiles)} mile`;
  if (item.mileageStatus === 'pending') return '確定待ち';
  return '登録済み';
}

/** 外へ出る URL（友だち追加の LIFF と、ウェビナー）。ボタンと同じ見た目の<a>にする */
function OpportunityLink({ item }: { item: MileageOpportunity }) {
  return (
    <a className="lc-button lc-button--primary lc-button--md lc-button--full" href={item.url}>
      <span className="lc-button__label">{item.ctaLabel}</span>
      <Icon name="chevron-right" size={20} className="lc-button__icon" />
    </a>
  );
}

export function MileageOpportunities({ items }: { items: MileageOpportunity[] }) {
  const accountItems = items.filter((item) => item.type === 'friend_add');
  const webinarItems = items.filter((item) => item.type === 'webinar');
  if (accountItems.length === 0 && webinarItems.length === 0) return null;
  const registered = accountItems.filter((item) => item.completed).length;

  return (
    <>
      {accountItems.length > 0 && (
        <section className="lc-liff-section" aria-labelledby="aff-accounts">
          <header className="lc-aff-head">
            <h2 id="aff-accounts" className="lc-liff-section__title">
              LINE アカウント登録マイル
            </h2>
            <p className="lc-aff-muted">アカウントごとの登録状況と、マイルの反映状況</p>
            <p>
              <StatusBadge tone={registered === accountItems.length ? 'success' : 'info'}>
                {registered}/{accountItems.length} 登録済み
              </StatusBadge>
            </p>
          </header>
          <ul className="lc-aff-list">
            {accountItems.map((item) => (
              <li key={item.id} className="lc-aff-item">
                <div className="lc-aff-item__top">
                  <h3 className="lc-aff-item__title">{item.title}</h3>
                  <StatusBadge tone={item.completed ? (item.mileageStatus === 'pending' ? 'warning' : 'success') : 'info'} icon={item.completed ? undefined : 'plus'}>
                    {accountReward(item)}
                  </StatusBadge>
                </div>
                <p>{item.description}</p>
                {item.completed ? (
                  <p className="lc-aff-done">
                    <Icon name="check" size={20} />
                    登録済み
                  </p>
                ) : (
                  <OpportunityLink item={item} />
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {webinarItems.length > 0 && (
        <section className="lc-liff-section" aria-labelledby="aff-webinars">
          <header className="lc-aff-head">
            <h2 id="aff-webinars" className="lc-liff-section__title">
              今、マイルを増やせます
            </h2>
            <p className="lc-aff-muted">まだ取り切っていないウェビナーの特典</p>
          </header>
          <ul className="lc-aff-list">
            {webinarItems.map((item) => (
              <li key={item.id} className="lc-aff-item">
                <div className="lc-aff-item__top">
                  <h3 className="lc-aff-item__title">{item.title}</h3>
                  <StatusBadge tone="info" icon="plus">
                    最大 +{n(item.rewardMiles)} mile
                  </StatusBadge>
                </div>
                <p>{item.description}</p>
                {item.progressPercent > 0 && (
                  <div className="lc-aff-progress">
                    <label htmlFor={`prog-${item.id}`}>現在の視聴進捗 {item.progressPercent}%</label>
                    <progress id={`prog-${item.id}`} max={100} value={item.progressPercent} />
                  </div>
                )}
                <OpportunityLink item={item} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function HistoryRow({ item }: { item: MileageHistoryItem }) {
  return (
    <li className={item.status === 'void' ? 'lc-aff-history__row lc-aff-history__row--void' : 'lc-aff-history__row'}>
      <div>
        <p className="lc-aff-history__reason">{item.reason}</p>
        <p className="lc-aff-muted">
          {mileageSourceLabel(item.source)}・{formatMileageDate(item.occurredAt)}
          {item.status === 'pending' && '・確定待ち'}
          {item.status === 'void' && '・取消'}
        </p>
      </div>
      <p className="lc-aff-history__amount">
        {item.amount > 0 ? '+' : ''}
        {n(item.amount)} mile
      </p>
    </li>
  );
}

export function MileageHistory({ wallet }: { wallet: MileageWalletData }) {
  const { history, insights } = wallet;
  return (
    <section className="lc-liff-section" aria-labelledby="aff-history">
      <header className="lc-aff-head">
        <h2 id="aff-history" className="lc-liff-section__title">
          マイル履歴
        </h2>
        <p className="lc-aff-muted">行動のあと、定期集計で反映されます。{insights.rewardedActions > 0 && `これまでに ${n(insights.rewardedActions)} 回獲得しています。`}</p>
      </header>
      {history.length === 0 ? (
        <p className="lc-liff-empty">LINE やウェビナーで行動すると、ここにマイル履歴が表示されます</p>
      ) : (
        <details className="lc-aff-details">
          <summary>履歴を表示する（直近 {history.length} 件）</summary>
          <ul className="lc-aff-history">
            {history.map((item) => (
              <HistoryRow key={item.id} item={item} />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
