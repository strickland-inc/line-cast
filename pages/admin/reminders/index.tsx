// /admin/reminders。リマインダーの一覧。行を開くと、有効の切り替えと削除、ステップの一覧と追加が出る。
import '../../../src/styles/pages/delivery.css';
import { Fragment, useState } from 'react';
import { Button, ConfirmDialog, EmptyState, Icon, Notification, PageHeader, StatusBadge, Switch } from '../../../src/ui';
import { AccountScope, ActionFeedback, formatDate, messageTypeLabel, summarizeContent, useRunAction } from '../../../src/ui/delivery';
import { AddStepDialog } from '../../../src/ui/delivery/reminders/AddStepDialog';
import { CreateReminderDialog } from '../../../src/ui/delivery/reminders/CreateReminderDialog';
import { firstLines, formatOffset } from '../../../src/ui/delivery/reminders/offset';
import type { Props } from './index.server';

type Reminder = Props['reminders'][number];
type Step = Reminder['steps'][number];

export default function RemindersPage({ viewer, account, reminders }: Props) {
  const { pending, error, notice, run, clear } = useRunAction();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [addingTo, setAddingTo] = useState<Reminder | null>(null);
  const [deleting, setDeleting] = useState<Reminder | null>(null);
  const [deletingStep, setDeletingStep] = useState<{ reminder: Reminder; step: Step } | null>(null);

  const toggleOpen = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const toggleActive = (r: Reminder, next: boolean) =>
    run(`toggle-${r.id}`, '/admin/reminders?toggle', { data: { id: r.id, isActive: next }, success: `「${r.name}」を${next ? '有効' : '無効'}にしました。` });

  const removeReminder = async () => {
    if (!deleting) return;
    const target = deleting;
    const res = await run('delete', '/admin/reminders?delete', { data: { id: target.id }, success: `「${target.name}」を削除しました。` });
    if (res) setDeleting(null);
  };

  const removeStep = async () => {
    if (!deletingStep) return;
    const { reminder, step } = deletingStep;
    const res = await run('delete-step', '/admin/reminders?deleteStep', {
      data: { reminderId: reminder.id, stepId: step.id },
      success: `ステップ（${formatOffset(step.offsetMinutes)}）を削除しました。`,
    });
    if (res) setDeletingStep(null);
  };

  const dialogOpen = creating || addingTo !== null || deleting !== null || deletingStep !== null;
  const newButton = viewer.canManage ? (
    <Button icon="plus" onClick={() => setCreating(true)} disabled={!account}>
      新規リマインダー
    </Button>
  ) : undefined;

  return (
    <div className="lc-stack">
      <PageHeader
        title="リマインダー"
        description="予約日時などの基準時刻から、前や後の決めた時刻にメッセージを送ります。"
        meta={account ? undefined : <AccountScope account={null} />}
        actions={newButton}
      />

      <ActionFeedback error={dialogOpen ? null : error} notice={notice} onDismiss={clear} />

      {!viewer.canManage && (
        <Notification type="info" title="閲覧のみ" announce="none">
          <p>リマインダーの作成、変更、削除、ステップの追加と削除はオーナーと管理者だけができます。</p>
        </Notification>
      )}

      {reminders.length === 0 ? (
        <EmptyState
          title="リマインダーがありません"
          description={account ? '新しいリマインダーを作ると、ここに並びます。' : '先にサイドバーで LINE アカウントを選んでください。'}
          action={account ? newButton : undefined}
        />
      ) : (
        <div className="lc-table" role="region" aria-label="リマインダーの一覧" tabIndex={0}>
          <table className="lc-table__table">
            <caption className="lc-table__caption lc-visually-hidden">リマインダーの一覧（{reminders.length} 件）。行のボタンで開くと、ステップが見えます。</caption>
            <thead>
              <tr>
                <th scope="col" className="lc-table__th">
                  <span className="lc-visually-hidden">開閉</span>
                </th>
                <th scope="col" className="lc-table__th">名前と説明</th>
                <th scope="col" className="lc-table__th">状態</th>
                <th scope="col" className="lc-table__th">作成日</th>
              </tr>
            </thead>
            <tbody>
              {reminders.map((r) => {
                const isOpen = open.has(r.id);
                const panelId = `reminder-${r.id}`;
                return (
                  <Fragment key={r.id}>
                    <tr>
                      <td className="lc-table__cell">
                        <button
                          type="button"
                          className="lc-reminder-toggle"
                          aria-expanded={isOpen}
                          aria-controls={panelId}
                          aria-label={`「${r.name}」のステップを${isOpen ? '閉じる' : '開く'}`}
                          onClick={() => toggleOpen(r.id)}
                        >
                          <Icon name={isOpen ? 'chevron-down' : 'chevron-right'} size={24} />
                        </button>
                      </td>
                      <th scope="row" className="lc-table__cell">
                        <span className="lc-reminder-name">{r.name}</span>
                        {r.description && <span className="lc-reminder-description">{r.description}</span>}
                      </th>
                      <td className="lc-table__cell">
                        <StatusBadge tone={r.isActive ? 'success' : 'neutral'}>{r.isActive ? '有効' : '無効'}</StatusBadge>
                      </td>
                      <td className="lc-table__cell">{formatDate(r.createdAt)}</td>
                    </tr>
                    {isOpen && (
                      <tr id={panelId} className="lc-reminder-panel">
                        <td className="lc-table__cell" colSpan={4}>
                          <div className="lc-stack lc-stack--sm">
                            <div className="lc-delivery-actions">
                              {viewer.canManage && (
                                <>
                                  <Switch
                                    label={<span className="lc-visually-hidden">「{r.name}」を有効にする</span>}
                                    checked={r.isActive}
                                    disabled={pending === `toggle-${r.id}`}
                                    onText="有効"
                                    offText="無効"
                                    onChange={(next) => void toggleActive(r, next)}
                                  />
                                  <Button size="sm" variant="secondary" icon="plus" onClick={() => setAddingTo(r)}>
                                    ステップを追加
                                  </Button>
                                  <Button size="sm" variant="tertiary" icon="trash" aria-label={`「${r.name}」を削除`} onClick={() => setDeleting(r)}>
                                    削除
                                  </Button>
                                </>
                              )}
                            </div>
                            {r.steps.length === 0 ? (
                              <p>ステップがありません。「ステップを追加」で、送る時刻とメッセージを足してください。</p>
                            ) : (
                              <ol className="lc-reminder-steps" aria-label={`「${r.name}」のステップ（早い順）`}>
                                {r.steps.map((s) => (
                                  <li key={s.id} className="lc-reminder-step">
                                    <div className="lc-reminder-step__head">
                                      <strong>{formatOffset(s.offsetMinutes)}</strong>
                                      <StatusBadge tone="info">{messageTypeLabel(s.messageType)}</StatusBadge>
                                      {viewer.canManage && (
                                        <Button
                                          size="sm"
                                          variant="tertiary"
                                          icon="trash"
                                          aria-label={`${formatOffset(s.offsetMinutes)}のステップを削除`}
                                          onClick={() => setDeletingStep({ reminder: r, step: s })}
                                        >
                                          削除
                                        </Button>
                                      )}
                                    </div>
                                    <p className="lc-reminder-step__content">
                                      {s.messageType === 'text' ? firstLines(s.messageContent, 3) : summarizeContent(s.messageType, s.messageContent, 60)}
                                    </p>
                                  </li>
                                ))}
                              </ol>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <CreateReminderDialog open={creating} onClose={() => setCreating(false)} run={run} pending={pending === 'create'} error={creating ? error : null} />
      <AddStepDialog open={addingTo !== null} onClose={() => setAddingTo(null)} reminder={addingTo} run={run} pending={pending === 'add-step'} error={addingTo ? error : null} />

      <ConfirmDialog
        open={deleting !== null}
        title="リマインダーを削除しますか？"
        confirmLabel="削除する"
        danger
        pending={pending === 'delete'}
        onCancel={() => setDeleting(null)}
        onConfirm={removeReminder}
      >
        <p>「{deleting?.name}」と、そのステップ、友だちの登録を削除します。削除した内容は元に戻せません。</p>
        {error && deleting && <p role="alert">{error}</p>}
      </ConfirmDialog>

      <ConfirmDialog
        open={deletingStep !== null}
        title="ステップを削除しますか？"
        confirmLabel="削除する"
        danger
        pending={pending === 'delete-step'}
        onCancel={() => setDeletingStep(null)}
        onConfirm={removeStep}
      >
        <p>「{deletingStep?.reminder.name}」の「{deletingStep && formatOffset(deletingStep.step.offsetMinutes)}」のステップを削除します。削除した内容は元に戻せません。</p>
        {error && deletingStep && <p role="alert">{error}</p>}
      </ConfirmDialog>
    </div>
  );
}
