// /admin/affiliates（既定のタブ）。アフィリエイターの一覧、作成、編集、削除と、1人の詳細（?open=<id>）。
import { Link, useRouter } from '@void/react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { Href } from 'void/routes';
import type { Props } from '../../../pages/admin/affiliates/index.server';
import { Button } from '../Button';
import { DataTable, type DataTableColumn } from '../DataTable';
import { ConfirmDialog, Dialog } from '../Dialog';
import { EmptyState, Notification, StatusBadge } from '../feedback';
import { Checkbox, RadioGroup, TextField } from '../form';
import { Card, StatCard } from '../layout';
import { CopyField } from './CopyField';
import { formatCount, formatDate, formatDateTime, formatYen, machineDateTime, shortId } from './format';
import { withQuery } from './QueryForm';
import { useServerAction } from './useServerAction';

type Row = Props['affiliates'][number];
type Detail = NonNullable<Props['detail']>;
type Journey = Detail['journeys']['items'][number];
type LinkView = Detail['links'][number];

const DETAIL_ID = 'affiliate-detail';

function openHref(path: string, query: URLSearchParams, id: string | null): Href {
  const href: string = withQuery(path, query, { open: id, beforeAt: null, beforeId: null, created: null, friendSearch: null });
  return (id ? href + '#' + DETAIL_ID : href) as Href;
}

// ─── 作成 ─────────────────────────────────────────────────────────────────

function CreateDialog({
  open,
  onClose,
  onCreated,
  friendSearch,
  candidates,
}: {
  open: boolean;
  onClose: () => void;
  /** 作成できた。action が ?created= へ転送するので、ここでは URL を触らない */
  onCreated: () => void;
  friendSearch: string;
  candidates: Props['friendCandidates'];
}) {
  const router = useRouter();
  const formId = `aff-create${useId()}`;
  const create = useServerAction();
  const [term, setTerm] = useState(friendSearch);
  const [friendId, setFriendId] = useState('');
  const [rate, setRate] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { reset } = create;

  useEffect(() => {
    if (!open) return;
    setFriendId('');
    setRate('');
    reset();
  }, [open, reset]);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  // 検索は loader が行う（?friendSearch=）。打ち終わって 250ms 待ってから読む
  const onSearch = (value: string) => {
    setTerm(value);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void router.visit(withQuery(router.path, router.query, { friendSearch: value.trim() || null, created: null }), {
        preserveScroll: true,
        preserveState: true,
        replace: true,
      });
    }, 250);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const ok = await create.run('/admin/affiliates?createAffiliate', { friendId, commissionRate: rate });
    if (ok) onCreated();
  };

  const searched = friendSearch.trim() !== '';
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="アフィリエイター新規作成"
      description="LINE の友だちを選んでアフィリエイターにします。コードは自動で作り、初回のリンクを発行します。"
      size="lg"
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            キャンセル
          </Button>
          <Button type="submit" form={formId} loading={create.pending}>
            作成する
          </Button>
        </>
      }
    >
      <div className="lc-an-form">
        {create.error && (
          <Notification type="error" title="作成できませんでした" headingLevel={3}>
            <p>{create.error}</p>
          </Notification>
        )}
        <TextField
          label="友だちを名前で検索"
          type="search"
          value={term}
          onChange={(e) => onSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.preventDefault();
          }}
          autoComplete="off"
          hint="表示名の一部を入力すると、候補を20件まで出します。"
        />
        <p className="lc-text-muted" role="status" aria-live="polite">
          {searched ? (candidates.length > 0 ? `${candidates.length}件見つかりました` : '該当する友だちがいません') : ''}
        </p>
        <form id={formId} className="lc-an-form" onSubmit={submit} noValidate>
          {candidates.length > 0 ? (
            <RadioGroup
              label="友だち"
              required
              name="friendId"
              value={friendId}
              onChange={setFriendId}
              error={create.fieldErrors.friendId}
              options={candidates.map((f) => ({
                value: f.id,
                label: `${f.displayName ?? '（名前なし）'}${f.accountName ? `（${f.accountName}）` : ''}`,
                hint: f.isAffiliate ? '既にアフィリエイターです' : undefined,
                disabled: f.isAffiliate,
              }))}
            />
          ) : (
            create.fieldErrors.friendId && (
              <p className="lc-field__error" role="alert">
                {create.fieldErrors.friendId}
              </p>
            )
          )}
          <TextField
            label="報酬率（%）"
            hint="任意。参考報酬（売上 × 率 / 100）の計算に使います。"
            inputMode="decimal"
            value={rate}
            onChange={(e) => setRate(e.target.value)}
            error={create.fieldErrors.commissionRate}
            width={8}
          />
        </form>
      </div>
    </Dialog>
  );
}

// ─── 編集 ─────────────────────────────────────────────────────────────────

function EditDialog({ target, onClose, onSaved }: { target: Row | null; onClose: () => void; onSaved: (message: string) => void }) {
  const formId = `aff-edit${useId()}`;
  const save = useServerAction();
  const [name, setName] = useState('');
  const [rate, setRate] = useState('');
  const [active, setActive] = useState(true);
  const { reset } = save;
  useEffect(() => {
    if (!target) return;
    setName(target.name);
    setRate(String(target.commissionRate));
    setActive(target.isActive);
    reset();
  }, [target, reset]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!target) return;
    const ok = await save.run('/admin/affiliates?updateAffiliate', { id: target.id, name, commissionRate: rate, isActive: active });
    if (ok) onSaved(`「${name.trim()}」を更新しました。`);
  };

  return (
    <Dialog
      open={target !== null}
      onClose={onClose}
      title="アフィリエイターを編集"
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            キャンセル
          </Button>
          <Button type="submit" form={formId} loading={save.pending}>
            保存する
          </Button>
        </>
      }
    >
      <form id={formId} className="lc-an-form" onSubmit={submit} noValidate>
        {save.error && (
          <Notification type="error" title="保存できませんでした" headingLevel={3}>
            <p>{save.error}</p>
          </Notification>
        )}
        <TextField label="名前" required value={name} onChange={(e) => setName(e.target.value)} error={save.fieldErrors.name} autoComplete="off" />
        <TextField
          label="報酬率（%）"
          inputMode="decimal"
          value={rate}
          onChange={(e) => setRate(e.target.value)}
          error={save.fieldErrors.commissionRate}
          width={8}
        />
        <Checkbox
          label="有効にする"
          hint="無効にしても、発行済みのリンクと過去の成果は残ります。"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
        />
      </form>
    </Dialog>
  );
}

// ─── 詳細 ─────────────────────────────────────────────────────────────────

function AffiliateDetailView({ detail, onDeleteLink }: { detail: Detail; onDeleteLink: (link: LinkView) => void }) {
  const router = useRouter();
  const { affiliate, report, links, journeys, cursor } = detail;
  // 「さらに読み込む」で読んだ前のページを、同じアフィリエイターの間だけ手元に積む
  const [earlier, setEarlier] = useState<{ affiliateId: string; items: Journey[] }>({ affiliateId: '', items: [] });
  const stacked = cursor && earlier.affiliateId === affiliate.id ? earlier.items : [];
  const seen = new Set(stacked.map((j) => j.friendId));
  const shown = [...stacked, ...journeys.items.filter((j) => !seen.has(j.friendId))];
  const dupIds = new Set(report.duplicateFlags.map((d) => d.friendId));
  const dupGroups = new Map<string, string[]>();
  for (const d of report.duplicateFlags) dupGroups.set(d.identityKey, [...(dupGroups.get(d.identityKey) ?? []), d.friendId]);

  const loadMore = () => {
    if (!journeys.nextCursor) return;
    setEarlier({ affiliateId: affiliate.id, items: shown });
    void router.visit(
      withQuery(router.path, router.query, { beforeAt: journeys.nextCursor.beforeAt, beforeId: journeys.nextCursor.beforeId }),
      { preserveScroll: true, preserveState: true, replace: true },
    );
  };

  const offerColumns: DataTableColumn<Detail['report']['byOffer'][number]>[] = [
    { key: 'offerName', header: '案件', rowHeader: true, cell: (o) => o.offerName },
    { key: 'rewardAmount', header: '報酬単価', align: 'end', cell: (o) => <span className="lc-an-num">{formatYen(o.rewardAmount)}</span> },
    { key: 'approved', header: '承認済み', align: 'end', cell: (o) => <span className="lc-an-num">{`${formatCount(o.conversionsApproved)}件`}</span> },
    { key: 'pending', header: '審査中', align: 'end', cell: (o) => <span className="lc-an-num">{`${formatCount(o.conversionsPending)}件`}</span> },
    { key: 'reward', header: '確定報酬', align: 'end', cell: (o) => <span className="lc-an-num">{formatYen(o.confirmedReward)}</span> },
  ];
  const pointColumns: DataTableColumn<Detail['report']['conversionsByPoint'][number]>[] = [
    { key: 'name', header: 'ポイント名', rowHeader: true, cell: (p) => p.name },
    { key: 'count', header: '件数', align: 'end', cell: (p) => <span className="lc-an-num">{`${formatCount(p.count)}件`}</span> },
    { key: 'value', header: '売上合計', align: 'end', cell: (p) => <span className="lc-an-num">{formatYen(p.value)}</span> },
  ];
  const linkColumns: DataTableColumn<LinkView>[] = [
    { key: 'refCode', header: 'ref_code', rowHeader: true, cell: (l) => <span className="lc-an-mono">{l.refCode}</span> },
    { key: 'label', header: 'ラベル', cell: (l) => l.label ?? '—' },
    { key: 'offerName', header: '案件', cell: (l) => l.offerName ?? '汎用' },
    { key: 'clickCount', header: 'クリック', align: 'end', cell: (l) => <span className="lc-an-num">{formatCount(l.clickCount)}</span> },
    {
      key: 'status',
      header: '状態',
      cell: (l) => (l.isActive ? <StatusBadge tone="success">有効</StatusBadge> : <StatusBadge tone="neutral">無効</StatusBadge>),
    },
    {
      key: 'actions',
      header: '操作',
      cell: (l) => (
        <Button variant="tertiary" size="sm" icon="trash" onClick={() => onDeleteLink(l)} aria-label={`リンク ${l.refCode} を削除`}>
          削除
        </Button>
      ),
    },
  ];
  const journeyColumns: DataTableColumn<Journey>[] = [
    {
      key: 'friend',
      header: '友だち',
      rowHeader: true,
      cell: (j) => (
        <span className="lc-an-aff-who">
          <span>{j.displayName ?? '（名前なし）'}</span>
          {dupIds.has(j.friendId) && <StatusBadge tone="warning">重複の疑い</StatusBadge>}
        </span>
      ),
    },
    { key: 'addedAt', header: '追加日', cell: (j) => <time dateTime={machineDateTime(j.addedAt)}>{formatDate(j.addedAt)}</time> },
    { key: 'refCode', header: 'ref_code', cell: (j) => <span className="lc-an-mono">{j.refCode ?? '—'}</span> },
    { key: 'touch', header: 'タッチ', align: 'end', cell: (j) => <span className="lc-an-num">{formatCount(j.touchCount)}</span> },
    { key: 'form', header: 'フォーム', align: 'end', cell: (j) => <span className="lc-an-num">{formatCount(j.formCount)}</span> },
    { key: 'cv', header: 'CV', align: 'end', cell: (j) => <span className="lc-an-num">{formatCount(j.conversionCount)}</span> },
    {
      key: 'last',
      header: '最終行動',
      cell: (j) => (
        <time className="lc-an-nowrap" dateTime={machineDateTime(j.lastEventAt)}>
          {formatDateTime(j.lastEventAt)}
        </time>
      ),
    },
  ];

  return (
    <div id={DETAIL_ID} tabIndex={-1} className="lc-an-aff-detail">
      <Card
        title={`「${affiliate.name}」の詳細`}
        actions={
          <Link href={openHref(router.path, router.query, null)} className="lc-an-aff-close" preserveScroll>
            詳細を閉じる
          </Link>
        }
      >
        <div className="lc-stack">
          <div className="lc-an-stats">
            <StatCard label="クリック (ref_tracking)" value={formatCount(report.clicks)} unit="回" />
            <StatCard label="友だち追加" value={formatCount(report.friendAdds)} unit="人" />
            <StatCard label="CV 件数（却下除く）" value={formatCount(report.conversions)} unit="件" />
            <StatCard
              label="確定報酬"
              value={formatYen(report.confirmedReward)}
              note={`承認済み ${report.conversionsApproved}件 / 審査中 ${report.conversionsPending}件 / 却下 ${report.conversionsRejected}件`}
            />
          </div>

          {dupGroups.size > 0 && (
            <Notification type="warning" title="同じ人の可能性がある友だちがいます" headingLevel={3} announce="none">
              <p>プロフィール画像や紐付けたユーザーが同じ友だちです。成果の承認の前に確かめてください。</p>
              <ul className="lc-an-chips" role="list">
                {[...dupGroups.values()].flat().map((friendId) => (
                  <li key={friendId}>
                    <StatusBadge tone="warning">
                      <span className="lc-an-mono">{shortId(friendId)}</span>
                    </StatusBadge>
                  </li>
                ))}
              </ul>
            </Notification>
          )}

          <div className="lc-an-section">
            <h3 className="lc-an-aff-subtitle" id={`${DETAIL_ID}-offer`}>
              案件別内訳
            </h3>
            <DataTable
              caption="案件別内訳"
              hideCaption
              dense
              columns={offerColumns}
              rows={report.byOffer}
              rowKey={(o) => o.offerId}
              empty="案件に紐づく成果はまだありません。"
            />
          </div>

          <div className="lc-an-section">
            <h3 className="lc-an-aff-subtitle" id={`${DETAIL_ID}-point`}>
              CVポイント別内訳
            </h3>
            <DataTable
              caption="CVポイント別内訳"
              hideCaption
              dense
              columns={pointColumns}
              rows={report.conversionsByPoint}
              rowKey={(p) => p.conversionPointId}
              empty="成果はまだありません。"
            />
          </div>

          <div className="lc-an-section">
            <h3 className="lc-an-aff-subtitle" id={`${DETAIL_ID}-links`}>
              リンク別クリック
            </h3>
            <DataTable
              caption="リンク別クリック"
              hideCaption
              dense
              columns={linkColumns}
              rows={links}
              rowKey={(l) => l.id}
              empty="リンクはまだありません。"
            />
            {links[0] && <CopyField label={`最新のリンクの URL（${links[0].refCode}）`} value={links[0].url} />}
          </div>

          <div className="lc-an-section">
            <h3 className="lc-an-aff-subtitle" id={`${DETAIL_ID}-journeys`}>
              帰属ジャーニー
            </h3>
            {cursor && stacked.length === 0 && (
              <p>
                途中のページから表示しています。
                <Link href={withQuery(router.path, router.query, { beforeAt: null, beforeId: null })} preserveScroll>
                  最初から表示する
                </Link>
              </p>
            )}
            <DataTable
              caption={`帰属した友だち（${shown.length}人を表示）`}
              hideCaption
              dense
              columns={journeyColumns}
              rows={shown}
              rowKey={(j) => j.friendId}
              rowClassName={(j) => (dupIds.has(j.friendId) ? 'lc-an-aff-row--dup' : undefined)}
              empty="帰属された友だちがまだいません"
            />
            {journeys.nextCursor && (
              <div>
                <Button variant="secondary" onClick={loadMore}>
                  さらに読み込む
                </Button>
              </div>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}

// ─── タブの本体 ─────────────────────────────────────────────────────────────

export function AffiliatorsTab({
  affiliates,
  detail,
  detailMissing,
  openId,
  friendSearch,
  friendCandidates,
  created,
}: Pick<Props, 'affiliates' | 'detail' | 'detailMissing' | 'openId' | 'friendSearch' | 'friendCandidates' | 'created'>) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [deletingLink, setDeletingLink] = useState<LinkView | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const remove = useServerAction();

  const closeCreate = () => {
    setCreating(false);
    if (friendSearch) {
      void router.visit(withQuery(router.path, router.query, { friendSearch: null }), { preserveScroll: true, preserveState: true, replace: true });
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    const ok = await remove.run('/admin/affiliates?deleteAffiliate', { id: deleting.id });
    if (ok) setNotice(`「${deleting.name}」を削除しました。`);
    setDeleting(null);
  };

  const confirmDeleteLink = async () => {
    if (!deletingLink || !detail) return;
    const ok = await remove.run('/admin/affiliates?deleteLink', { affiliateId: detail.affiliate.id, linkId: deletingLink.id });
    if (ok) setNotice(`リンク ${deletingLink.refCode} を削除しました。`);
    setDeletingLink(null);
  };

  const columns: DataTableColumn<Row>[] = [
    {
      key: 'name',
      header: '名前',
      rowHeader: true,
      cell: (a) => {
        const isOpen = openId === a.id;
        return (
          <Link
            href={openHref(router.path, router.query, isOpen ? null : a.id)}
            className="lc-an-aff-name"
            aria-expanded={isOpen}
            aria-controls={isOpen ? DETAIL_ID : undefined}
            preserveScroll={isOpen}
          >
            {a.name}
            <span className="lc-visually-hidden">{isOpen ? '（詳細を閉じる）' : '（詳細を見る）'}</span>
          </Link>
        );
      },
    },
    { key: 'code', header: 'コード', cell: (a) => <span className="lc-an-mono lc-an-nowrap">{a.code}</span> },
    { key: 'friend', header: '友だち紐付', cell: (a) => (a.friendId ? 'あり' : 'なし') },
    { key: 'linkCount', header: 'リンク数', align: 'end', cell: (a) => <span className="lc-an-num">{formatCount(a.linkCount)}</span> },
    { key: 'clicks', header: 'クリック', align: 'end', cell: (a) => <span className="lc-an-num">{formatCount(a.clicks)}</span> },
    { key: 'friendAdds', header: '友だち追加', align: 'end', cell: (a) => <span className="lc-an-num">{formatCount(a.friendAdds)}</span> },
    { key: 'conversions', header: 'CV', align: 'end', cell: (a) => <span className="lc-an-num">{formatCount(a.conversions)}</span> },
    { key: 'revenue', header: '売上', align: 'end', cell: (a) => <span className="lc-an-num">{formatYen(a.revenue)}</span> },
    { key: 'estimatedReward', header: '参考報酬', align: 'end', cell: (a) => <span className="lc-an-num">{formatYen(a.estimatedReward)}</span> },
    { key: 'rate', header: '率', align: 'end', cell: (a) => <span className="lc-an-num">{`${a.commissionRate}%`}</span> },
    {
      key: 'status',
      header: '状態',
      cell: (a) => (a.isActive ? <StatusBadge tone="success">有効</StatusBadge> : <StatusBadge tone="neutral">無効</StatusBadge>),
    },
    {
      key: 'actions',
      header: '操作',
      cell: (a) => (
        <div className="lc-an-row-actions">
          <Button variant="tertiary" size="sm" icon="edit" onClick={() => setEditing(a)} aria-label={`「${a.name}」を編集`}>
            編集
          </Button>
          <Button variant="tertiary" size="sm" icon="trash" onClick={() => setDeleting(a)} aria-label={`「${a.name}」を削除`}>
            削除
          </Button>
        </div>
      ),
    },
  ];

  return (
    <section className="lc-an-section" aria-labelledby="aff-list-title">
      <div className="lc-an-toolbar">
        <h2 className="lc-an-section__title" id="aff-list-title">
          アフィリエイター
        </h2>
        <div className="lc-an-toolbar__end">
          <Button icon="plus" onClick={() => setCreating(true)}>
            新規作成
          </Button>
        </div>
      </div>

      {created && (
        <Notification type="success" title="初期リンクを発行しました" headingLevel={3}>
          <p>「{created.name}」をアフィリエイターにしました。このリンクを本人に渡してください。</p>
          <CopyField label="初期リンクの URL" value={created.url} />
        </Notification>
      )}
      {notice && <Notification type="success" title={notice} onDismiss={() => setNotice(null)} />}
      {remove.error && (
        <Notification type="error" title="削除できませんでした" onDismiss={remove.reset}>
          <p>{remove.error}</p>
        </Notification>
      )}
      {detailMissing && (
        <Notification type="warning" title="このアフィリエイターは見つかりません" announce="none">
          <p>削除されたか、URL が違います。一覧から選び直してください。</p>
        </Notification>
      )}

      {affiliates.length === 0 ? (
        <EmptyState
          title="アフィリエイターがまだ登録されていません"
          description="「新規作成」から、LINE の友だちをアフィリエイターにできます。"
          headingLevel={3}
        />
      ) : (
        <DataTable
          caption={`アフィリエイターの一覧（${affiliates.length}人）。名前を押すと詳細を開きます`}
          hideCaption
          columns={columns}
          rows={affiliates}
          rowKey={(a) => a.id}
          rowClassName={(a) => (a.id === openId ? 'lc-an-aff-row--open' : undefined)}
        />
      )}

      {detail && <AffiliateDetailView detail={detail} onDeleteLink={setDeletingLink} />}

      <CreateDialog open={creating} onClose={closeCreate} onCreated={() => setCreating(false)} friendSearch={friendSearch} candidates={friendCandidates} />
      <EditDialog
        target={editing}
        onClose={() => setEditing(null)}
        onSaved={(message) => {
          setEditing(null);
          setNotice(message);
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        title="アフィリエイターを削除しますか？"
        confirmLabel="削除する"
        danger
        pending={remove.pending}
        onConfirm={confirmDelete}
        onCancel={() => setDeleting(null)}
      >
        <p>
          「{deleting?.name}」を削除します。発行したリンクとクリックの記録も消えます。成果の記録は残りますが、このアフィリエイターとの紐付けは外れます。この操作は取り消せません。
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        open={deletingLink !== null}
        title="リンクを削除しますか？"
        confirmLabel="削除する"
        danger
        pending={remove.pending}
        onConfirm={confirmDeleteLink}
        onCancel={() => setDeletingLink(null)}
      >
        <p>
          リンク {deletingLink?.refCode} を削除します。配ったリンクから来た人は、このアフィリエイターに帰属しなくなります。過去の成果の記録は残ります。この操作は取り消せません。
        </p>
      </ConfirmDialog>
    </section>
  );
}
