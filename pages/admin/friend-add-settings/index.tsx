// /admin/friend-add-settings。アカウントごとの枠に、友だち追加時に動くシナリオを並べる。
// 有効なシナリオが0件のアカウントは、文とアイコンで警告する（色だけにしない）。
import '../../../src/styles/pages/delivery.css';
import { Link } from '@void/react';
import { useState } from 'react';
import type { Href } from 'void/routes';
import { Button, Card, EmptyState, Notification, PageHeader, StatusBadge, Switch } from '../../../src/ui';
import { AccountScope, ActionFeedback, formatDate, useRunAction } from '../../../src/ui/delivery';
import { CreateScenarioDialog } from '../../../src/ui/delivery/scenarios/CreateScenarioDialog';
import { DELIVERY_MODE_LABEL } from '../../../src/ui/delivery/scenarios/labels';
import type { Props } from './index.server';

type Scenario = Props['orphans'][number];
type Account = Props['accounts'][number];

function ScenarioRow({ scenario, canManage, pending, onToggle }: { scenario: Scenario; canManage: boolean; pending: boolean; onToggle: (next: boolean) => void }) {
  const href = `/admin/scenarios/detail?id=${encodeURIComponent(scenario.id)}` as Href;
  return (
    <li className="lc-fas-row">
      <div className="lc-fas-row__main">
        <p className="lc-fas-row__name">
          <Link href={href}>{scenario.name}</Link>
          {scenario.lineAccountId === null && (
            <>
              {' '}
              <StatusBadge tone="warning">全アカ共通</StatusBadge>
            </>
          )}
        </p>
        {scenario.description && <p className="lc-fas-row__description">{scenario.description}</p>}
        <p className="lc-fas-row__meta">
          {DELIVERY_MODE_LABEL[scenario.deliveryMode] ?? scenario.deliveryMode}・ステップ {scenario.stepCount} 件・更新 {formatDate(scenario.updatedAt)}
        </p>
      </div>
      <div className="lc-fas-row__state">
        {canManage ? (
          <Switch
            label={<span className="lc-visually-hidden">「{scenario.name}」を有効にする</span>}
            checked={scenario.isActive}
            disabled={pending}
            onText="有効"
            offText="無効"
            onChange={onToggle}
          />
        ) : (
          <StatusBadge tone={scenario.isActive ? 'success' : 'neutral'}>{scenario.isActive ? '有効' : '無効'}</StatusBadge>
        )}
      </div>
    </li>
  );
}

export default function FriendAddSettingsPage({ viewer, accounts, orphans }: Props) {
  const { pending, error, notice, run, clear } = useRunAction();
  const [creatingFor, setCreatingFor] = useState<Account | null>(null);

  const toggle = (s: Scenario, next: boolean) =>
    run(`toggle-${s.id}`, '/admin/friend-add-settings?toggle', {
      data: { id: s.id, isActive: next },
      success: `「${s.name}」を${next ? '有効' : '無効'}にしました。`,
    });

  return (
    <div className="lc-stack">
      <PageHeader
        title="友だち追加時設定"
        description="新しく友だちになった人に、どのシナリオが届くかをアカウントごとに確かめます。"
        meta={<AccountScope account={null} allAccounts note="全アカウント共通のシナリオは、すべての枠に出ます。" />}
      />

      <ActionFeedback error={creatingFor ? null : error} notice={notice} onDismiss={clear} />

      {!viewer.canManage && (
        <Notification type="info" title="閲覧のみ" announce="none">
          <p>シナリオの切り替えと作成は、オーナーか管理者だけができます。</p>
        </Notification>
      )}

      {accounts.length === 0 && orphans.length === 0 ? (
        <EmptyState title="LINE アカウントが登録されていません" description="LINE アカウントを登録すると、ここに友だち追加時のシナリオが並びます。" />
      ) : (
        accounts.map((account) => (
          <Card
            key={account.id}
            title={account.name}
          >
            <div className="lc-stack lc-stack--sm">
              <p className="lc-fas-status">
                {account.activeCount === 0 ? (
                  <StatusBadge tone="danger">有効 0 件・新しい友だちに何も届きません</StatusBadge>
                ) : (
                  <StatusBadge tone="success">有効 {account.activeCount} 件</StatusBadge>
                )}
              </p>
              <p className="lc-fas-channel">
                チャネル ID：{account.channelId}
                {!account.isActive && '・このアカウントは停止中です'}
              </p>
              {account.scenarios.length === 0 ? (
                <p>友だち追加時のシナリオがありません。</p>
              ) : (
                <ul className="lc-fas-list" role="list" aria-label={`${account.name}の友だち追加時シナリオ`}>
                  {account.scenarios.map((s) => (
                    <ScenarioRow
                      key={s.id}
                      scenario={s}
                      canManage={viewer.canManage}
                      pending={pending === `toggle-${s.id}`}
                      onToggle={(next) => void toggle(s, next)}
                    />
                  ))}
                </ul>
              )}
              {viewer.canManage && account.scenarios.filter((s) => s.lineAccountId === account.id).length === 0 && (
                <div>
                  <Button variant="secondary" icon="plus" onClick={() => setCreatingFor(account)} aria-label={`${account.name}でシナリオを作成`}>
                    シナリオを作成
                  </Button>
                </div>
              )}
            </div>
          </Card>
        ))
      )}

      {orphans.length > 0 && (
        <Card title="削除済みアカウントに残っているシナリオ">
          <div className="lc-stack lc-stack--sm">
            <p>次のシナリオは、もう存在しない LINE アカウントに結び付いています。どの友だちにも届きません。</p>
            <ul className="lc-fas-list" role="list" aria-label="削除済みアカウントのシナリオ">
              {orphans.map((s) => (
                <li key={s.id} className="lc-fas-row">
                  <div className="lc-fas-row__main">
                    <p className="lc-fas-row__name">
                      <Link href={`/admin/scenarios/detail?id=${encodeURIComponent(s.id)}` as Href}>{s.name}</Link>
                    </p>
                    <p className="lc-fas-row__meta">元のアカウント ID：{s.lineAccountId}</p>
                  </div>
                  <div className="lc-fas-row__state">
                    <StatusBadge tone={s.isActive ? 'success' : 'neutral'}>{s.isActive ? '有効' : '無効'}</StatusBadge>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </Card>
      )}

      {viewer.canManage && (
        <CreateScenarioDialog
          open={creatingFor !== null}
          onClose={() => setCreatingFor(null)}
          tags={[]}
          run={run}
          pending={pending === 'create'}
          error={creatingFor ? error : null}
          defaultTrigger="friend_add"
          lockTrigger
          actionUrl="/admin/friend-add-settings?create"
          defaultName={creatingFor ? `${creatingFor.name} ウェルカム` : ''}
          extraData={{ lineAccountId: creatingFor?.id }}
          note={creatingFor ? `「${creatingFor.name}」の友だち追加時シナリオを、無効の状態で作ります。ステップを入れてから有効にしてください。` : undefined}
        />
      )}
    </div>
  );
}
