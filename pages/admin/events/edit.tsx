// /admin/events/edit?id=。イベントを「概要」「予約枠」「公開設定」の3つのタブで編集する。削除もここから。
import '../../../src/styles/pages/booking.css';
import { useState } from 'react';
import type { Href } from 'void/routes';
import {
  Button,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  LinkButton,
  Notification,
  PageHeader,
  StatusBadge,
  Tabs,
  type DataTableColumn,
} from '../../../src/ui';
import {
  CopyField,
  NoAccountState,
  PageNoticeBanner,
  formatJstDateTime,
  formatJstRange,
  isoOf,
  usePageAction,
} from '../../../src/ui/booking';
import { EventOverviewFields, EventPublishFields } from '../../../src/ui/booking/EventFields';
import { AddSlotDialog, BulkSlotDialog } from '../../../src/ui/booking/EventSlotDialogs';
import {
  draftFromEvent,
  eventAccountUrl,
  eventReservationUrl,
  eventTemplateUrl,
  parseIds,
  validateDraft,
  type DraftErrors,
  type EventDraft,
  type EventRow,
  type SlotRow,
} from '../../../src/ui/booking/event-model';
import type { Props } from './edit.server';

type TabId = 'overview' | 'slots' | 'publish';

function ReservationUrls({ event, accounts, base, liffId }: { event: EventRow; accounts: Props['accounts']; base: string; liffId: string | null }) {
  if (event.is_published !== 1) {
    return (
      <Notification type="warning" title="現在「下書き」状態です" announce="none">
        <p>友だちの予約画面には出ていません。「公開設定」タブで「公開する」を選んで保存してください。</p>
      </Notification>
    );
  }
  if (event.target_type === 'multi-account-dedup') {
    const ids = parseIds(event.account_ids);
    const targets = accounts.filter((a) => ids.includes(a.id));
    return (
      <section className="lc-event-urls" aria-labelledby="event-urls-title">
        <h2 id="event-urls-title" className="lc-event-urls__title">
          予約 URL
        </h2>
        <CopyField
          label="配信用のテンプレート URL"
          value={eventTemplateUrl(event.id)}
          hint="一斉配信に貼ると、{{liff_id}} が友だちごとのアカウントの値に置き換わります。"
        />
        <h3 className="lc-event-urls__subtitle">アカウントごとの固定 URL（QR コードや LP に貼る用）</h3>
        {targets.length === 0 && <p>対象のアカウントが選ばれていません。</p>}
        {targets.map((a) =>
          a.liffId ? (
            <CopyField key={a.id} label={`${a.country ? `${a.country} ` : ''}${a.name}`} value={eventAccountUrl(a.liffId, event.id)} />
          ) : (
            <Notification key={a.id} type="warning" title={`${a.name}: LIFF ID が未設定です`} announce="none" headingLevel={4}>
              <p>LINE アカウントの画面で LIFF ID を設定すると、このアカウントの URL を出せます。</p>
            </Notification>
          ),
        )}
      </section>
    );
  }
  if (!liffId) {
    return (
      <Notification type="warning" title="予約 URL を出せません" announce="none">
        <p>選択中のアカウントに LIFF ID が設定されていません。LINE アカウントの画面で設定してください。</p>
      </Notification>
    );
  }
  return (
    <section className="lc-event-urls" aria-labelledby="event-urls-title">
      <h2 id="event-urls-title" className="lc-event-urls__title">
        予約 URL
      </h2>
      <CopyField label="友だちに送る予約 URL" value={eventReservationUrl(base, liffId, event.id)} />
    </section>
  );
}

function SlotsPanel({ slots, page }: { slots: SlotRow[]; page: ReturnType<typeof usePageAction> }) {
  const [addOpen, setAddOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [deleting, setDeleting] = useState<SlotRow | null>(null);

  const addSlots = (items: Array<{ starts_at: string; ends_at: string; capacity: number | null }>) =>
    page.run('addSlots', '/admin/events/edit?addSlots', { data: { slots: items }, success: `予約枠を${items.length}件追加しました` });

  const columns: DataTableColumn<SlotRow>[] = [
    {
      key: 'when',
      header: '日時（日本時間）',
      rowHeader: true,
      cell: (s) => (
        <>
          <time dateTime={isoOf(s.starts_at)}>{formatJstDateTime(s.starts_at).replace(/ \d{2}:\d{2}$/, '')}</time>{' '}
          {formatJstRange(s.starts_at, s.ends_at)}
        </>
      ),
    },
    { key: 'capacity', header: '定員', align: 'end', cell: (s) => (s.capacity == null ? '無制限' : `${s.capacity}名`) },
    { key: 'count', header: '予約数', align: 'end', cell: (s) => `${s.active_count}件` },
    {
      key: 'active',
      header: '受付',
      cell: (s) => (s.is_active === 1 ? <StatusBadge tone="success">受付中</StatusBadge> : <StatusBadge icon="pause">停止中</StatusBadge>),
    },
    {
      key: 'actions',
      header: '操作',
      cell: (s) => {
        const label = formatJstDateTime(s.starts_at);
        return (
          <div className="lc-cluster lc-cluster--sm">
            <Button
              variant="tertiary"
              size="sm"
              loading={page.pending === `toggle:${s.id}`}
              aria-label={`${label}の枠の受付を${s.is_active === 1 ? '止める' : '再開する'}`}
              onClick={() =>
                page.run(`toggle:${s.id}`, '/admin/events/edit?toggleSlot', {
                  data: { slotId: s.id, active: s.is_active !== 1 },
                  success: `${label}の枠の受付を${s.is_active === 1 ? '止めました' : '再開しました'}`,
                })
              }
            >
              {s.is_active === 1 ? '受付を止める' : '受付を再開する'}
            </Button>
            {s.active_count > 0 ? (
              <span className="lc-text-muted">予約があるため削除できません</span>
            ) : (
              <Button variant="tertiary" size="sm" icon="trash" aria-label={`${label}の枠を削除`} onClick={() => setDeleting(s)}>
                削除
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="lc-stack lc-stack--sm">
      <div className="lc-cluster lc-cluster--sm">
        <Button icon="plus" onClick={() => setAddOpen(true)}>
          枠を追加
        </Button>
        <Button variant="secondary" icon="plus" onClick={() => setBulkOpen(true)}>
          一括で追加
        </Button>
      </div>
      <DataTable
        caption="予約枠"
        hideCaption
        columns={columns}
        rows={slots}
        rowKey={(s) => s.id}
        empty="予約枠がありません。「枠を追加」か「一括で追加」で作成してください。"
      />
      {addOpen && <AddSlotDialog open onClose={() => setAddOpen(false)} onSubmit={addSlots} pending={page.pending === 'addSlots'} />}
      {bulkOpen && <BulkSlotDialog open onClose={() => setBulkOpen(false)} onSubmit={addSlots} pending={page.pending === 'addSlots'} />}
      <ConfirmDialog
        open={deleting !== null}
        title="予約枠を削除しますか？"
        confirmLabel="削除する"
        danger
        pending={page.pending === 'deleteSlot'}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          await page.run('deleteSlot', '/admin/events/edit?deleteSlot', {
            data: { slotId: deleting.id },
            success: `${formatJstDateTime(deleting.starts_at)}の枠を削除しました`,
          });
          setDeleting(null);
        }}
      >
        <p>{deleting ? formatJstDateTime(deleting.starts_at) : ''}の枠を削除します。この操作は取り消せません。予約がある枠は削除できません。</p>
      </ConfirmDialog>
    </div>
  );
}

function Editor({ event, slots, accounts, account, base }: { event: EventRow; slots: SlotRow[]; accounts: Props['accounts']; account: NonNullable<Props['account']>; base: string }) {
  const [tab, setTab] = useState<TabId>('overview');
  const [draft, setDraft] = useState<EventDraft>(() => draftFromEvent(event, account.id));
  const [errors, setErrors] = useState<DraftErrors>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const page = usePageAction();

  const set = <K extends keyof EventDraft>(key: K, value: EventDraft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const save = async (next?: TabId) => {
    const found = validateDraft(draft);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      page.setNotice({ type: 'error', text: '入力に誤りがあります。各欄の下の文を確かめてください。' });
      const overviewKeys = ['name', 'venue_url', 'image_url', 'description', 'account_ids'];
      if (Object.keys(found).some((k) => overviewKeys.includes(k))) setTab('overview');
      else setTab('publish');
      return;
    }
    const ok = await page.run('save', '/admin/events/edit?save', { data: { ...draft }, success: '保存しました' });
    if (ok && next) setTab(next);
  };

  const saveBar = (label: string, next?: TabId) => (
    <div className="lc-cluster lc-cluster--sm">
      <Button onClick={() => save()} loading={page.pending === 'save'}>
        {label}
      </Button>
      {next && (
        <Button variant="secondary" iconEnd="chevron-right" onClick={() => save(next)}>
          保存して次へ
        </Button>
      )}
    </div>
  );

  return (
    <>
      <PageNoticeBanner notice={page.notice} onDismiss={page.clearNotice} />
      <ReservationUrls event={event} accounts={accounts} base={base} liffId={account.liffId} />
      <Tabs
        label="イベントの設定"
        selectedId={tab}
        onSelect={(id) => setTab(id as TabId)}
        tabs={[
          {
            id: 'overview',
            label: '1. 概要',
            panel: (
              <div className="lc-stack">
                <EventOverviewFields draft={draft} errors={errors} set={set} accounts={accounts} currentAccountId={account.id} />
                {saveBar('概要を保存', 'slots')}
              </div>
            ),
          },
          {
            id: 'slots',
            label: '2. 予約枠',
            badge: `${slots.length}件`,
            panel: <SlotsPanel slots={slots} page={page} />,
          },
          {
            id: 'publish',
            label: '3. 公開設定',
            panel: (
              <div className="lc-stack">
                <EventPublishFields draft={draft} errors={errors} set={set} />
                {saveBar('公開設定を保存')}
              </div>
            ),
          },
        ]}
      />
      <section className="lc-event-danger" aria-labelledby="event-delete-title">
        <h2 id="event-delete-title" className="lc-event-urls__title">
          イベントの削除
        </h2>
        <p>承認待ちか確定の予約が残っているイベントは削除できません。先に予約をキャンセルしてください。</p>
        <Button variant="danger" icon="trash" onClick={() => setConfirmDelete(true)}>
          このイベントを削除
        </Button>
      </section>
      <ConfirmDialog
        open={confirmDelete}
        title="イベントを削除しますか？"
        confirmLabel="削除する"
        danger
        pending={page.pending === 'delete'}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={async () => {
          await page.run('delete', '/admin/events/edit?delete');
          setConfirmDelete(false);
        }}
      >
        <p>「{event.name}」を削除します。予約枠と過去の予約の記録は残りますが、一覧と予約画面からは消えます。</p>
      </ConfirmDialog>
    </>
  );
}

export default function EventEditPage({ id, account, event, slots, accounts, base, loadError, notFound }: Props) {
  const title = event?.name ?? 'イベントの編集';
  return (
    <div className="lc-stack">
      <PageHeader
        title={title}
        breadcrumbs={[{ label: 'イベント予約', href: '/admin/events' }, { label: title }]}
        actions={
          event ? (
            <LinkButton variant="secondary" href={`/admin/events/bookings?id=${encodeURIComponent(event.id)}` as Href}>
              予約を確認
            </LinkButton>
          ) : undefined
        }
      />
      {!id ? (
        <EmptyState title="イベントが指定されていません" description="イベントの一覧から開いてください。" action={<LinkButton href="/admin/events">イベントの一覧へ</LinkButton>} />
      ) : !account ? (
        <NoAccountState what="イベント" />
      ) : notFound ? (
        <EmptyState title="イベントが見つかりません" description="削除されたか、選択中のアカウントのイベントではありません。" action={<LinkButton href="/admin/events">イベントの一覧へ</LinkButton>} />
      ) : loadError || !event ? (
        <ErrorState title="イベントを読み込めませんでした" />
      ) : (
        <Editor key={event.id} event={event} slots={slots} accounts={accounts} account={account} base={base} />
      )}
    </div>
  );
}
