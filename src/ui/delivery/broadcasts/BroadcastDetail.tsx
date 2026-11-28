// 一斉配信1件の確認、編集、テスト送信、本送信、送信中の進み具合、送信後の実績。
import { useRouter } from '@void/react';
import { useEffect, useState } from 'react';
import type { Href } from 'void/routes';
import type { Props } from '../../../../pages/admin/broadcasts/index.server';
import { Button, LinkButton } from '../../Button';
import { ConfirmDialog } from '../../Dialog';
import { DataTable } from '../../DataTable';
import { ErrorState, Notification, StatusBadge } from '../../feedback';
import { Switch } from '../../form';
import { Card, PageHeader } from '../../layout';
import { formatDateTime, formatNumber, formatRate } from '../format';
import { messageTypeLabel } from '../messages';
import { MessagePreview } from '../MessagePreview';
import { ActionFeedback, useRunAction } from '../useRunAction';
import { BroadcastForm } from './BroadcastForm';
import { SegmentBuilder, describeConditions, type SegmentConditionData } from './SegmentBuilder';
import { SendConfirmDialog } from './SendConfirmDialog';
import { TestSendSection } from './TestSendSection';
import { broadcastStatus, targetLabel } from './status';

type DetailProps = Extract<Props, { kind: 'detail' }>;

const POLL_MS = 3000;

export function BroadcastDetail({ viewer, account, broadcast, tags, targetTagName, accountLabels, audience, insight, perAccount, testRecipients }: DetailProps) {
  const router = useRouter();
  const { pending, error, notice, run, clear } = useRunAction();
  const [editing, setEditing] = useState(false);
  const [editingSegment, setEditingSegment] = useState(false);
  const [confirmSend, setConfirmSend] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const sending = broadcast?.status === 'sending';
  useEffect(() => {
    if (!sending) return;
    const timer = setInterval(() => void router.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [sending, router]);

  const back = (
    <LinkButton href={'/admin/broadcasts' as Href} variant="tertiary" icon="chevron-left">
      一覧に戻る
    </LinkButton>
  );

  if (!broadcast) {
    return (
      <div className="lc-stack">
        <PageHeader title="配信が見つかりません" actions={back} />
        <ErrorState title="配信が見つかりません" description="削除されたか、URL が正しくありません。一覧から開き直してください。" headingLevel={2} />
      </div>
    );
  }

  const status = broadcastStatus(broadcast);
  const open = broadcast.status === 'draft' || broadcast.status === 'scheduled';
  const draft = broadcast.status === 'draft';
  const dedup = broadcast.targetType === 'multi-account-dedup';
  const tagName = (id: string) => tags.find((t) => t.id === id)?.name ?? '（削除されたタグ）';
  const saved = broadcast.segmentConditions as SegmentConditionData | null;
  const percent = broadcast.totalCount > 0 ? Math.min(100, Math.round((broadcast.successCount / broadcast.totalCount) * 100)) : 0;
  const sourceNames = dedup
    ? (audience?.perAccount ?? []).map((a) => ({ name: accountLabels[a.accountId] ?? a.accountId, sendCount: a.sendCount }))
    : broadcast.lineAccountId
      ? [{ name: accountLabels[broadcast.lineAccountId] ?? broadcast.lineAccountId }]
      : [];

  const send = async () => {
    await run('send', '/admin/broadcasts?send', { data: { id: broadcast.id }, success: '送信を開始しました。' });
    setConfirmSend(false);
  };
  const remove = async () => {
    const res = await run('delete', '/admin/broadcasts?delete', { data: { id: broadcast.id } });
    setConfirmDelete(false);
    if (res) await router.visit('/admin/broadcasts' as never);
  };

  const sentRows = (perAccount ?? []).filter((r) => r.sent > 0);
  const complete = sentRows.length > 0 && sentRows.every((r) => r.uniqueImpression !== null && r.uniqueClick !== null);
  const sum = (key: 'sent' | 'uniqueImpression' | 'uniqueClick') => (perAccount ?? []).reduce((n, r) => n + (r[key] ?? 0), 0);

  return (
    <div className="lc-stack">
      <PageHeader
        title={broadcast.title}
        breadcrumbs={[{ label: '一斉配信', href: '/admin/broadcasts' as Href }, { label: broadcast.title }]}
        meta={
          <StatusBadge tone={status.tone} icon={status.icon}>
            {status.label}
          </StatusBadge>
        }
        actions={back}
      />
      <ActionFeedback error={error} notice={notice} onDismiss={clear} />

      {broadcast.lastError && (
        <Notification type="warning" title="配信状況の確認が必要です">
          <p>{broadcast.lastError}</p>
        </Notification>
      )}
      {!viewer.canManage && open && (
        <Notification type="info" title="送信と予約はオーナーか管理者だけ" announce="none">
          <p>下書きの編集とテスト送信はできます。本送信と予約はオーナーか管理者に依頼してください。</p>
        </Notification>
      )}

      {editing && open ? (
        <BroadcastForm
          mode="edit"
          initial={{
            id: broadcast.id,
            title: broadcast.title,
            messageType: broadcast.messageType,
            messageContent: broadcast.messageContent,
            targetType: broadcast.targetType,
            targetTagId: broadcast.targetTagId,
            trackLinks: broadcast.trackLinks,
            scheduledAt: broadcast.scheduledAt,
            accountIds: broadcast.accountIds ?? [],
          }}
          tags={tags}
          events={[]}
          accounts={[]}
          canSchedule={viewer.canManage}
          accountName={account?.name ?? null}
          onCancel={() => setEditing(false)}
          onSaved={() => setEditing(false)}
        />
      ) : (
        <div className="lc-delivery-split">
          <Card title="メッセージ">
            <MessagePreview type={broadcast.messageType} content={broadcast.messageContent} />
          </Card>
          <Card title="配信設定">
            <dl className="lc-delivery-meta">
              <dt>種別</dt>
              <dd>{messageTypeLabel(broadcast.messageType)}</dd>
              <dt>配信対象</dt>
              <dd>
                {targetLabel({ ...broadcast, targetTagName })}
                {audience && `（対象 ${formatNumber(audience.count)} 人）`}
              </dd>
              {sourceNames.length > 0 && (
                <>
                  <dt>送信元</dt>
                  <dd>{sourceNames.map((s) => s.name).join('、')}</dd>
                </>
              )}
              <dt>状態</dt>
              <dd>{status.label}</dd>
              <dt>予約日時</dt>
              <dd>{formatDateTime(broadcast.scheduledAt)}</dd>
              {broadcast.sentAt && (
                <>
                  <dt>送信完了日時</dt>
                  <dd>{formatDateTime(broadcast.sentAt)}</dd>
                </>
              )}
            </dl>
            {open && broadcast.messageType !== 'image' && (
              <Switch
                label="リンクを短縮する（クリックを計測する）"
                checked={broadcast.trackLinks}
                disabled={pending === 'track'}
                onChange={(next) => run('track', '/admin/broadcasts?setTrackLinks', { data: { id: broadcast.id, trackLinks: next }, success: next ? 'リンクの短縮をオンにしました。' : 'リンクの短縮をオフにしました。' })}
              />
            )}
            {open && (
              <div className="lc-delivery-actions">
                <Button variant="secondary" icon="edit" onClick={() => setEditing(true)}>
                  内容を編集
                </Button>
                <Button variant="tertiary" icon="trash" onClick={() => setConfirmDelete(true)}>
                  削除
                </Button>
              </div>
            )}
          </Card>
        </div>
      )}

      {sending && (
        <Card title="送信の進み具合">
          <progress className="lc-broadcast-progress" max={Math.max(broadcast.totalCount, 1)} value={broadcast.successCount} aria-label="送信の進み具合" />
          <p role="status">
            送信中… {formatNumber(broadcast.successCount)} / {formatNumber(broadcast.totalCount)} 人（{percent}%）。この画面は自動で更新されます。
          </p>
        </Card>
      )}

      {broadcast.status === 'sent' && (
        <Card
          title="配信実績"
          actions={
            <Button size="sm" variant="secondary" icon="refresh" loading={pending === 'insight'} onClick={() => run('insight', '/admin/broadcasts?fetchInsight', { data: { id: broadcast.id }, success: 'インサイトを取得しました。' })}>
              インサイト取得
            </Button>
          }
        >
          {insight && insight.status === 'ready' ? (
            <dl className="lc-delivery-meta">
              <dt>配信</dt>
              <dd>{formatNumber(insight.delivered)}</dd>
              <dt>開封</dt>
              <dd>
                {formatNumber(insight.uniqueImpression)}（{formatRate(insight.openRate)}）
              </dd>
              <dt>クリック</dt>
              <dd>
                {formatNumber(insight.uniqueClick)}（{formatRate(insight.clickRate)}）
              </dd>
              <dt>取得日時</dt>
              <dd>{formatDateTime(insight.fetchedAt)}</dd>
            </dl>
          ) : (
            <p>集計はまだありません。LINE 側の反映に時間がかかります。「インサイト取得」で取り直せます。</p>
          )}
        </Card>
      )}

      {dedup && perAccount && perAccount.length > 0 && (
        <Card title="アカウント別の内訳">
          <DataTable
            caption="アカウント別の送信と実績"
            dense
            rows={perAccount}
            rowKey={(r) => r.accountId}
            columns={[
              { key: 'name', header: 'アカウント', rowHeader: true, cell: (r) => r.accountName },
              { key: 'sent', header: '送信', align: 'end', cell: (r) => formatNumber(r.sent) },
              { key: 'open', header: '開封', align: 'end', cell: (r) => formatNumber(r.uniqueImpression) },
              { key: 'click', header: 'クリック', align: 'end', cell: (r) => formatNumber(r.uniqueClick) },
            ]}
          />
          <p>
            合計：送信 {formatNumber(sum('sent'))}、開封 {complete ? formatNumber(sum('uniqueImpression')) : '—'}、クリック {complete ? formatNumber(sum('uniqueClick')) : '—'}
          </p>
          {!complete && broadcast.status === 'sent' && (
            <p>開封とクリックの合計は、すべてのアカウントの数値が揃うと表示します。LINE 側の集計の反映に最大30分かかります。送信数が約 200 に満たないアカウントは数値が出ません。</p>
          )}
        </Card>
      )}

      {open && !dedup && (
        <Card title="セグメント条件">
          <p>
            保存中の条件：<strong>{describeConditions(saved, tagName)}</strong>
            {saved && '。送信はこの条件で届けます。'}
          </p>
          {draft && !editingSegment && (
            <Button variant="secondary" onClick={() => setEditingSegment(true)}>
              セグメント条件を編集
            </Button>
          )}
          {draft && editingSegment && (
            <SegmentBuilder
              broadcastId={broadcast.id}
              accountId={broadcast.lineAccountId}
              saved={saved}
              tags={tags}
              applying={pending === 'segment'}
              onCancel={() => setEditingSegment(false)}
              onApply={async (conditions) => {
                const res = await run('segment', '/admin/broadcasts?saveSegment', { data: { id: broadcast.id, conditions }, success: 'セグメント条件を保存しました。' });
                if (res) setEditingSegment(false);
                return res !== null;
              }}
            />
          )}
        </Card>
      )}

      {draft && broadcast.lineAccountId && testRecipients && (
        <Card title="テスト送信">
          <TestSendSection broadcastId={broadcast.id} recipients={testRecipients} />
        </Card>
      )}

      {draft && viewer.canManage && (
        <div>
          <Button icon="check" onClick={() => setConfirmSend(true)}>
            この配信を送信する{audience ? `（${formatNumber(audience.count)} 人）` : ''}
          </Button>
        </div>
      )}

      <SendConfirmDialog
        open={confirmSend}
        title={broadcast.title}
        count={audience?.count ?? null}
        accounts={sourceNames}
        pending={pending === 'send'}
        onCancel={() => setConfirmSend(false)}
        onConfirm={send}
      />
      <ConfirmDialog open={confirmDelete} title="配信を削除しますか？" confirmLabel="削除する" danger pending={pending === 'delete'} onCancel={() => setConfirmDelete(false)} onConfirm={remove}>
        <p>「{broadcast.title}」を削除します。この操作は取り消せません。</p>
      </ConfirmDialog>
    </div>
  );
}
