// /admin/affiliates?tab=offers。ASP 案件の一覧、作成、編集、削除。
import { useRouter } from '@void/react';
import { useEffect, useId, useState, type FormEvent } from 'react';
import type { Props } from '../../../pages/admin/affiliates/index.server';
import { Button } from '../Button';
import { DataTable, type DataTableColumn } from '../DataTable';
import { ConfirmDialog, Dialog } from '../Dialog';
import { EmptyState, Notification, StatusBadge } from '../feedback';
import { Select, Switch, Textarea, TextField } from '../form';
import { formatCount, formatYen } from './format';
import { useServerAction } from './useServerAction';

type Offer = Props['offers'][number];
type Options = Props['options'];

interface OfferDraft {
  name: string;
  description: string;
  rewardAmount: string;
  rewardMiles: string;
  lineAccountId: string;
  tagId: string;
  scenarioId: string;
  isActive: boolean;
}

function draftOf(offer: Offer | null): OfferDraft {
  return {
    name: offer?.name ?? '',
    description: offer?.description ?? '',
    rewardAmount: offer ? String(offer.rewardAmount) : '',
    rewardMiles: offer ? String(offer.rewardMiles) : '',
    lineAccountId: offer?.lineAccountId ?? '',
    tagId: offer?.tagId ?? '',
    scenarioId: offer?.scenarioId ?? '',
    isActive: offer?.isActive ?? true,
  };
}

function OfferDialog({
  offer,
  options,
  open,
  onClose,
  onSaved,
}: {
  offer: Offer | null;
  options: Options;
  open: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const formId = `offer${useId()}`;
  const save = useServerAction();
  const [draft, setDraft] = useState<OfferDraft>(() => draftOf(offer));
  const { reset } = save;
  // 開くたびに、対象の案件の値で入力を作り直す
  useEffect(() => {
    if (!open) return;
    setDraft(draftOf(offer));
    reset();
  }, [open, offer, reset]);
  const set = <K extends keyof OfferDraft>(key: K, value: OfferDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const body = {
      name: draft.name,
      description: draft.description,
      rewardAmount: draft.rewardAmount,
      rewardMiles: draft.rewardMiles,
      lineAccountId: draft.lineAccountId || null,
      tagId: draft.tagId || null,
      scenarioId: draft.scenarioId || null,
    };
    const ok = offer
      ? await save.run('/admin/affiliates?updateOffer', { ...body, id: offer.id, isActive: draft.isActive })
      : await save.run('/admin/affiliates?createOffer', body);
    if (ok) onSaved(offer ? `「${draft.name.trim()}」を更新しました。` : `「${draft.name.trim()}」を作成しました。`);
  };

  const none = (label: string) => [{ value: '', label }];
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={offer ? '案件を編集' : '案件を新規作成'}
      size="lg"
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            キャンセル
          </Button>
          <Button type="submit" form={formId} loading={save.pending}>
            {offer ? '保存する' : '作成する'}
          </Button>
        </>
      }
    >
      <form id={formId} className="lc-an-form" onSubmit={submit} noValidate>
        {save.error && (
          <Notification type="error" title={offer ? '保存できませんでした' : '作成できませんでした'} headingLevel={3}>
            <p>{save.error}</p>
          </Notification>
        )}
        <TextField label="案件名" required value={draft.name} onChange={(e) => set('name', e.target.value)} error={save.fieldErrors.name} autoComplete="off" />
        <Textarea label="説明" rows={3} value={draft.description} onChange={(e) => set('description', e.target.value)} error={save.fieldErrors.description} />
        <div className="lc-an-form__grid">
          <TextField
            label="報酬額（円）"
            inputMode="numeric"
            value={draft.rewardAmount}
            onChange={(e) => set('rewardAmount', e.target.value)}
            error={save.fieldErrors.rewardAmount}
            hint="承認された成果1件ごとの報酬です。空なら0円。"
          />
          <TextField
            label="成果承認時の付与マイル"
            inputMode="numeric"
            value={draft.rewardMiles}
            onChange={(e) => set('rewardMiles', e.target.value)}
            error={save.fieldErrors.rewardMiles}
            hint="承認された紹介1件ごとに紹介者へ付与します。"
          />
        </div>
        <div className="lc-an-form__grid">
          <Select
            label="誘導 LINE アカウント"
            options={[...none('指定なし'), ...options.accounts.map((a) => ({ value: a.id, label: a.name }))]}
            value={draft.lineAccountId}
            onChange={(e) => set('lineAccountId', e.target.value)}
            error={save.fieldErrors.lineAccountId}
          />
          <Select
            label="タグ"
            options={[...none('指定なし'), ...options.tags.map((t) => ({ value: t.id, label: t.name }))]}
            value={draft.tagId}
            onChange={(e) => set('tagId', e.target.value)}
            error={save.fieldErrors.tagId}
          />
          <Select
            label="シナリオ"
            options={[...none('指定なし'), ...options.scenarios.map((s) => ({ value: s.id, label: s.name }))]}
            value={draft.scenarioId}
            onChange={(e) => set('scenarioId', e.target.value)}
            error={save.fieldErrors.scenarioId}
          />
        </div>
        {offer && (
          <Switch label="案件の状態" checked={draft.isActive} onChange={(v) => set('isActive', v)} onText="有効" offText="無効" />
        )}
      </form>
    </Dialog>
  );
}

export function OffersTab({ offers, options }: Pick<Props, 'offers' | 'options'>) {
  const router = useRouter();
  const [editing, setEditing] = useState<{ offer: Offer | null } | null>(null);
  const [deleting, setDeleting] = useState<Offer | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const remove = useServerAction();

  const name = (list: { id: string; name: string }[], id: string | null) => (id ? (list.find((x) => x.id === id)?.name ?? '（削除済み）') : '—');

  const confirmDelete = async () => {
    if (!deleting) return;
    const ok = await remove.run('/admin/affiliates?deleteOffer', { id: deleting.id });
    if (ok) setNotice(`「${deleting.name}」を削除しました。`);
    setDeleting(null);
  };

  const columns: DataTableColumn<Offer>[] = [
    { key: 'name', header: '案件名', rowHeader: true, cell: (o) => o.name },
    { key: 'description', header: '説明', cell: (o) => <span className="lc-an-aff-desc">{o.description || '—'}</span> },
    { key: 'rewardAmount', header: '報酬額', align: 'end', cell: (o) => <span className="lc-an-num">{formatYen(o.rewardAmount)}</span> },
    { key: 'rewardMiles', header: '付与マイル', align: 'end', cell: (o) => <span className="lc-an-num">{`${formatCount(o.rewardMiles)} mile`}</span> },
    { key: 'account', header: 'LINE アカウント', cell: (o) => name(options.accounts, o.lineAccountId) },
    { key: 'tag', header: 'タグ', cell: (o) => name(options.tags, o.tagId) },
    { key: 'scenario', header: 'シナリオ', cell: (o) => name(options.scenarios, o.scenarioId) },
    {
      key: 'status',
      header: '状態',
      cell: (o) => (o.isActive ? <StatusBadge tone="success">有効</StatusBadge> : <StatusBadge tone="neutral">無効</StatusBadge>),
    },
    {
      key: 'actions',
      header: '操作',
      cell: (o) => (
        <div className="lc-an-row-actions">
          <Button variant="tertiary" size="sm" icon="edit" onClick={() => setEditing({ offer: o })} aria-label={`「${o.name}」を編集`}>
            編集
          </Button>
          <Button variant="tertiary" size="sm" icon="trash" onClick={() => setDeleting(o)} aria-label={`「${o.name}」を削除`}>
            削除
          </Button>
        </div>
      ),
    },
  ];

  return (
    <section className="lc-an-section" aria-labelledby="aff-offers-title">
      <div className="lc-an-toolbar">
        <h2 className="lc-an-section__title" id="aff-offers-title">
          案件
        </h2>
        <div className="lc-an-toolbar__end lc-an-row-actions">
          <Button variant="secondary" icon="refresh" onClick={() => void router.refresh()}>
            更新
          </Button>
          <Button icon="plus" onClick={() => setEditing({ offer: null })}>
            新規案件
          </Button>
        </div>
      </div>
      {notice && <Notification type="success" title={notice} onDismiss={() => setNotice(null)} />}
      {remove.error && (
        <Notification type="error" title="削除できませんでした" onDismiss={remove.reset}>
          <p>{remove.error}</p>
        </Notification>
      )}
      {offers.length === 0 ? (
        <EmptyState
          title="案件がまだ登録されていません"
          description="右上の「新規案件」から作成してください。"
          headingLevel={3}
        />
      ) : (
        <DataTable caption={`案件の一覧（${offers.length}件）`} hideCaption columns={columns} rows={offers} rowKey={(o) => o.id} />
      )}
      <OfferDialog
        open={editing !== null}
        offer={editing?.offer ?? null}
        options={options}
        onClose={() => setEditing(null)}
        onSaved={(message) => {
          setEditing(null);
          setNotice(message);
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        title="案件を削除しますか？"
        confirmLabel="削除する"
        danger
        pending={remove.pending}
        onConfirm={confirmDelete}
        onCancel={() => setDeleting(null)}
      >
        <p>
          「{deleting?.name}」を削除します。発行済みのリンクは残り、案件との紐付けだけが外れます。この操作は取り消せません。
        </p>
      </ConfirmDialog>
    </section>
  );
}
