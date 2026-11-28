import { Suspense, use, useId } from 'react';
import type { AdminAccountItem, BotProfile } from '../../../server/accounts/admin-views';
import { Button } from '../../Button';
import { StatusBadge } from '../../feedback';
import { Switch } from '../../form';
import { formatJstDate } from '../../booking';
import { AccountSettings, countryLabel } from './AccountSettings';
import { FollowerImport } from './FollowerImport';
import { TestRecipients } from './TestRecipients';

export interface AccountCardProps {
  account: AdminAccountItem;
  profiles: Promise<Record<string, BotProfile>>;
  selected: boolean;
  canDelete: boolean;
  /** 有効・無効の切り替え中 */
  toggling: boolean;
  onToggleActive: (next: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
}

/** LINE の bot のプロフィール（表示名・アイコン・basicId）。届くまではアカウント名と Channel ID だけを出す */
function ProfileLine({ account, profiles }: { account: AdminAccountItem; profiles: Promise<Record<string, BotProfile>> }) {
  const profile = use(profiles)[account.id];
  return <ProfileView account={account} profile={profile} />;
}

function ProfileView({ account, profile }: { account: AdminAccountItem; profile?: BotProfile }) {
  const displayName = profile?.displayName || account.name;
  return (
    <div className="lc-account-card__profile">
      {profile?.pictureUrl ? (
        <img className="lc-account-card__avatar" src={profile.pictureUrl} alt="" width={48} height={48} />
      ) : (
        <span className="lc-account-card__avatar lc-account-card__avatar--initial" aria-hidden="true">
          {displayName.slice(0, 1)}
        </span>
      )}
      <div>
        <p className="lc-account-card__display-name">LINE の表示名: {displayName}</p>
        <p className="lc-text-muted lc-account-card__ids">
          {profile?.basicId ? `${profile.basicId} · ` : ''}Channel: {account.channelId}
        </p>
      </div>
    </div>
  );
}

function SetBadge({ label, on }: { label: string; on: boolean }) {
  return (
    <StatusBadge tone={on ? 'success' : 'neutral'}>
      {label} {on ? '設定済み' : '未設定'}
    </StatusBadge>
  );
}

/** アカウント1件。見出し、プロフィール、状態、統計、設定、テスト送信先、既存友だちの移行 */
export function AccountCard({ account, profiles, selected, canDelete, toggling, onToggleActive, onEdit, onDelete }: AccountCardProps) {
  const headingId = `account${useId()}`;
  return (
    <section className={`lc-account-card${selected ? ' lc-account-card--selected' : ''}`} aria-labelledby={headingId}>
      <div className="lc-account-card__header">
        <h2 className="lc-account-card__title" id={headingId}>
          {account.name}
        </h2>
        <div className="lc-cluster lc-cluster--sm">
          {selected && (
            <StatusBadge tone="info" icon="check">
              操作中
            </StatusBadge>
          )}
          {account.isActive ? <StatusBadge tone="success">有効</StatusBadge> : <StatusBadge>無効</StatusBadge>}
        </div>
      </div>
      <Suspense fallback={<ProfileView account={account} />}>
        <ProfileLine account={account} profiles={profiles} />
      </Suspense>

      <dl className="lc-account-card__stats">
        <div>
          <dt>友だち</dt>
          <dd>{account.stats.friendCount.toLocaleString('ja-JP')}人</dd>
        </div>
        <div>
          <dt>配信中のシナリオ</dt>
          <dd>{account.stats.activeScenarios.toLocaleString('ja-JP')}件</dd>
        </div>
        <div>
          <dt>今月の送信</dt>
          <dd>{account.stats.messagesThisMonth.toLocaleString('ja-JP')}通</dd>
        </div>
      </dl>
      <div className="lc-cluster lc-cluster--sm">
        <SetBadge label="LINE Login" on={Boolean(account.loginChannelId)} />
        <SetBadge label="LIFF" on={Boolean(account.liffId)} />
        <span className="lc-text-muted">
          国・地域: {countryLabel(account.country)} ／ 役割: {account.role || '未設定'} ／ 登録日: {formatJstDate(account.createdAt)}
        </span>
      </div>

      <div className="lc-account-card__actions">
        <Switch
          label={`${account.name}を有効にする`}
          checked={account.isActive}
          disabled={toggling}
          onText="有効"
          offText="無効"
          onChange={onToggleActive}
        />
        <div className="lc-cluster lc-cluster--sm">
          {account.isActive && !selected && (
            <form method="post" action="/admin/select-account">
              <input type="hidden" name="accountId" value={account.id} />
              <input type="hidden" name="returnTo" value="/admin/accounts" />
              <Button type="submit" variant="secondary" size="sm" aria-label={`${account.name}を操作するアカウントにする`}>
                このアカウントを操作
              </Button>
            </form>
          )}
          <Button variant="tertiary" size="sm" icon="edit" onClick={onEdit} aria-label={`${account.name}を編集`}>
            編集
          </Button>
          {canDelete && (
            <Button variant="tertiary" size="sm" icon="trash" onClick={onDelete} aria-label={`${account.name}を削除`}>
              削除
            </Button>
          )}
        </div>
      </div>

      <AccountSettings accountId={account.id} country={account.country} role={account.role} />
      <TestRecipients accountId={account.id} initial={account.testRecipients} />
      <FollowerImport accountId={account.id} accountName={account.name} initial={account.followerImport} />
    </section>
  );
}
