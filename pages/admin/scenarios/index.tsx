// /admin/scenarios。シナリオ配信の一覧。カードに名前、状態、配信方式、開始条件、ステップ数を出す。
import '../../../src/styles/pages/delivery.css';
import { Link } from '@void/react';
import { useState } from 'react';
import type { Href } from 'void/routes';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  LinkButton,
  Notification,
  PageHeader,
  StatusBadge,
  Switch,
} from '../../../src/ui';
import { AccountScope, ActionFeedback, useRunAction } from '../../../src/ui/delivery';
import { CreateScenarioDialog } from '../../../src/ui/delivery/scenarios/CreateScenarioDialog';
import { DELIVERY_MODE_LABEL, TRIGGER_LABEL } from '../../../src/ui/delivery/scenarios/labels';
import type { Props } from './index.server';

type Scenario = Props['scenarios'][number];

export default function ScenariosPage({ viewer, account, scenarios, tags }: Props) {
  const { pending, error, notice, run, clear } = useRunAction();
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<Scenario | null>(null);
  const [confirmToggle, setConfirmToggle] = useState<{ scenario: Scenario; next: boolean } | null>(null);

  const toggle = async (scenario: Scenario, next: boolean) => {
    setConfirmToggle(null);
    await run(`toggle-${scenario.id}`, '/admin/scenarios?toggle', {
      data: { id: scenario.id, isActive: next },
      success: `「${scenario.name}」を${next ? '有効' : '無効'}にしました。`,
    });
  };

  const requestToggle = (scenario: Scenario, next: boolean) => {
    if (scenario.lineAccountId === null) setConfirmToggle({ scenario, next });
    else void toggle(scenario, next);
  };

  const remove = async () => {
    if (!deleting) return;
    const target = deleting;
    const res = await run('delete', '/admin/scenarios?delete', { data: { id: target.id }, success: `「${target.name}」を削除しました。` });
    if (res) setDeleting(null);
  };

  return (
    <div className="lc-stack">
      <PageHeader
        title="シナリオ配信"
        description="友だち追加やタグの付与をきっかけに、決めた順と間隔でメッセージを届けます。"
        meta={<AccountScope account={account} note="全アカウント共通のシナリオも表示します。" />}
        actions={
          viewer.canManage ? (
            <Button icon="plus" onClick={() => setCreating(true)}>
              新規シナリオ
            </Button>
          ) : undefined
        }
      />

      <ActionFeedback error={error} notice={notice} onDismiss={clear} />

      {!viewer.canManage && (
        <Notification type="info" title="閲覧のみ" announce="none">
          <p>シナリオの作成、変更、削除はオーナーか管理者だけができます。</p>
        </Notification>
      )}

      {scenarios.length === 0 ? (
        <EmptyState
          title="シナリオがありません"
          description="新しいシナリオを作ると、ここに並びます。"
          action={
            viewer.canManage ? (
              <Button icon="plus" onClick={() => setCreating(true)}>
                新規シナリオ
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul className="lc-scenario-grid" role="list" aria-label="シナリオの一覧">
          {scenarios.map((s) => (
            <li key={s.id} className="lc-scenario-card">
              <article className="lc-stack lc-stack--sm" aria-labelledby={`scenario-${s.id}`}>
                <h2 className="lc-scenario-card__title" id={`scenario-${s.id}`}>
                  <Link href={`/admin/scenarios/detail?id=${encodeURIComponent(s.id)}` as Href}>{s.name}</Link>
                </h2>
                <p className="lc-cluster lc-cluster--sm">
                  <StatusBadge tone={s.isActive ? 'success' : 'neutral'}>{s.isActive ? '有効' : '無効'}</StatusBadge>
                  <StatusBadge tone="info" icon="clock">
                    {DELIVERY_MODE_LABEL[s.deliveryMode] ?? s.deliveryMode}
                  </StatusBadge>
                  {s.lineAccountId === null && <StatusBadge tone="warning">全アカウント共通</StatusBadge>}
                </p>
                {s.description && <p className="lc-scenario-card__description">{s.description}</p>}
                <dl className="lc-delivery-meta">
                  <dt>開始条件</dt>
                  <dd>{TRIGGER_LABEL[s.triggerType] ?? s.triggerType}</dd>
                  <dt>ステップ</dt>
                  <dd>{s.stepCount} 件</dd>
                </dl>
                <div className="lc-delivery-actions">
                  <LinkButton href={`/admin/scenarios/detail?id=${encodeURIComponent(s.id)}` as Href} size="sm" variant="secondary" aria-label={`「${s.name}」の詳細と編集`}>
                    詳細と編集
                  </LinkButton>
                  {viewer.canManage && (
                    <>
                      <Switch
                        label={<span className="lc-visually-hidden">「{s.name}」を有効にする</span>}
                        checked={s.isActive}
                        disabled={pending === `toggle-${s.id}`}
                        onText="有効"
                        offText="無効"
                        onChange={(next) => requestToggle(s, next)}
                      />
                      <Button size="sm" variant="tertiary" icon="trash" onClick={() => setDeleting(s)} aria-label={`「${s.name}」を削除`}>
                        削除
                      </Button>
                    </>
                  )}
                </div>
              </article>
            </li>
          ))}
        </ul>
      )}

      {viewer.canManage && (
        <CreateScenarioDialog open={creating} onClose={() => setCreating(false)} tags={tags} run={run} pending={pending === 'create'} error={creating ? error : null} />
      )}

      <ConfirmDialog
        open={deleting !== null}
        title="シナリオを削除しますか？"
        confirmLabel="削除する"
        danger
        pending={pending === 'delete'}
        onCancel={() => setDeleting(null)}
        onConfirm={remove}
      >
        <p>「{deleting?.name}」と、そのステップと登録者の進み具合を削除します。この操作は取り消せません。</p>
        {deleting?.lineAccountId === null && <p>全アカウント共通のシナリオのため、全アカウントから消えます。</p>}
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmToggle !== null}
        title="全アカウント共通シナリオを変更しますか？"
        confirmLabel={confirmToggle?.next ? '有効にする' : '無効にする'}
        onCancel={() => setConfirmToggle(null)}
        onConfirm={() => confirmToggle && toggle(confirmToggle.scenario, confirmToggle.next)}
      >
        <p>「{confirmToggle?.scenario.name}」はすべての LINE アカウントで使われています。変更はすべてのアカウントに効きます。</p>
      </ConfirmDialog>
    </div>
  );
}
