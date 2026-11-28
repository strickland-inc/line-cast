// /admin/inflow-links。リファラルリンク（流入経路 URL）の一覧、作成・編集・登録・削除、ref ごとの友だち。
import '../../../src/styles/pages/analytics.css';
import { Link, useRouter } from '@void/react';
import { useState } from 'react';
import type { Href } from 'void/routes';
import {
  Button,
  Card,
  ConfirmDialog,
  DataTable,
  EmptyState,
  LinkButton,
  Notification,
  PageHeader,
  StatCard,
  StatusBadge,
  VisuallyHidden,
  type DataTableColumn,
} from '../../../src/ui';
import { formatCount, formatDate, formatDateTime } from '../../../src/ui/analytics/format';
import { CopyUrlButton } from '../../../src/ui/analytics/inflow-CopyUrlButton';
import { RouteDialog, type RouteDraft } from '../../../src/ui/analytics/inflow-RouteDialog';
import { LoadFailure, NavigationBusy } from '../../../src/ui/analytics/PageStates';
import { withQuery } from '../../../src/ui/analytics/QueryForm';
import { useServerAction } from '../../../src/ui/analytics/useServerAction';
import type { Props } from './index.server';

type Row = Props['rows'][number];

type Editing = { mode: 'create' | 'edit' | 'register'; draft: RouteDraft } | null;

function rowName(r: Row): string {
  return r.name ?? '(未登録)';
}

function emptyDraft(pools: Props['pools']): RouteDraft {
  return {
    id: null,
    name: '',
    refCode: '',
    tagId: null,
    poolId: pools.find((p) => p.slug === 'main')?.id ?? null,
    scenarioId: null,
    introTemplateId: null,
    runAccountFriendAddScenarios: true,
  };
}

function SourceBadge({ row }: { row: Row }) {
  if (row.source === 'tracked_link') return <StatusBadge tone="success">Tracked Link</StatusBadge>;
  if (row.source === 'orphan') return <StatusBadge tone="warning">未登録</StatusBadge>;
  if (!row.isActive) return <StatusBadge tone="neutral">停止中</StatusBadge>;
  return null;
}

export default function InflowLinksPage({
  rows,
  totalRows,
  totals,
  pools,
  options,
  optionsFailed,
  publicBase,
  expanded,
  loadFailed,
}: Props) {
  const router = useRouter();
  const [editing, setEditing] = useState<Editing>(null);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const remove = useServerAction();

  const poolName = (id: string | null) => pools.find((p) => p.id === id)?.name ?? null;
  const scenarioName = (id: string | null) => options.scenarios.find((s) => s.id === id)?.name ?? null;
  const tagOf = (id: string | null) => options.tags.find((t) => t.id === id) ?? null;
  const urlOf = (refCode: string) => `${publicBase}${encodeURIComponent(refCode)}`;
  const refHref = (refCode: string | null): Href => {
    const href: string = withQuery(router.path, router.query, { ref: refCode });
    return (refCode ? `${href}#ref-friends` : href) as unknown as Href;
  };

  const openEdit = (r: Row) =>
    setEditing({
      mode: 'edit',
      draft: {
        id: r.entryRouteId,
        name: r.name ?? '',
        refCode: r.refCode,
        tagId: r.tagId,
        poolId: r.poolId,
        scenarioId: r.scenarioId,
        introTemplateId: r.introTemplateId,
        runAccountFriendAddScenarios: r.runAccountFriendAddScenarios ?? true,
      },
    });

  const confirmDelete = async () => {
    if (!deleting?.entryRouteId) return;
    const ok = await remove.run('/admin/inflow-links?delete', { id: deleting.entryRouteId });
    if (ok) setNotice(`「${rowName(deleting)}」を削除しました。友だちの流入の記録は残ります。`);
    setDeleting(null);
  };

  const columns: DataTableColumn<Row>[] = [
    {
      key: 'name',
      header: '名前',
      rowHeader: true,
      cell: (r) => (
        <span className="lc-an-inflow-name">
          {r.source === 'entry_route' && r.entryRouteId ? (
            <Link href={`/admin/inflow-links/detail?id=${encodeURIComponent(r.entryRouteId)}` as Href}>{rowName(r)}</Link>
          ) : (
            <span>{rowName(r)}</span>
          )}
          <SourceBadge row={r} />
        </span>
      ),
    },
    { key: 'refCode', header: 'ref コード', cell: (r) => <span className="lc-an-mono lc-an-nowrap">{r.refCode}</span> },
    {
      key: 'pool',
      header: '送り先 Pool',
      cell: (r) =>
        r.source === 'tracked_link' ? (
          '—'
        ) : r.source === 'orphan' ? (
          '—'
        ) : (
          (poolName(r.poolId) ?? <span className="lc-text-muted">未設定</span>)
        ),
    },
    { key: 'scenario', header: '起動シナリオ', cell: (r) => scenarioName(r.scenarioId) ?? '—' },
    {
      key: 'tag',
      header: '自動付与タグ',
      cell: (r) => {
        const tag = tagOf(r.tagId);
        return tag ? (
          <span className="lc-an-tag">
            <span className="lc-an-swatch" style={{ ['--lc-an-swatch' as string]: tag.color }} aria-hidden="true" />
            {tag.name}
          </span>
        ) : (
          '—'
        );
      },
    },
    {
      key: 'mode',
      header: 'モード',
      cell: (r) => (r.runAccountFriendAddScenarios === null ? '—' : r.runAccountFriendAddScenarios ? '並走' : '上書き'),
    },
    {
      key: 'friends',
      header: '友だち数',
      align: 'end',
      cell: (r) => {
        const open = expanded?.refCode === r.refCode;
        return (
          <Link
            href={refHref(open ? null : r.refCode)}
            className="lc-an-num"
            aria-current={open ? 'true' : undefined}
            preserveScroll
          >
            {formatCount(r.stats.friendCount)}人
            <VisuallyHidden>{open ? '（一覧を閉じる）' : `（「${rowName(r)}」から追加した友だちを見る）`}</VisuallyHidden>
          </Link>
        );
      },
    },
    { key: 'clicks', header: 'クリック数', align: 'end', cell: (r) => <span className="lc-an-num">{formatCount(r.stats.clickCount)}</span> },
    { key: 'latest', header: '最新追加', cell: (r) => <span className="lc-an-nowrap">{formatDate(r.stats.latestAt)}</span> },
    { key: 'url', header: 'URL', cell: (r) => <CopyUrlButton url={urlOf(r.refCode)} label={`「${rowName(r)}」の URL ${urlOf(r.refCode)}`} /> },
    {
      key: 'actions',
      header: '操作',
      cell: (r) =>
        r.source === 'entry_route' ? (
          <span className="lc-an-row-actions">
            <Button variant="tertiary" size="sm" icon="edit" onClick={() => openEdit(r)}>
              編集
              <VisuallyHidden>（{rowName(r)}）</VisuallyHidden>
            </Button>
            <Button variant="tertiary" size="sm" icon="trash" onClick={() => setDeleting(r)}>
              削除
              <VisuallyHidden>（{rowName(r)}）</VisuallyHidden>
            </Button>
          </span>
        ) : r.source === 'orphan' ? (
          <Button
            variant="tertiary"
            size="sm"
            icon="plus"
            onClick={() => setEditing({ mode: 'register', draft: { ...emptyDraft(pools), name: r.name ?? '', refCode: r.refCode } })}
          >
            登録
            <VisuallyHidden>（{r.refCode}）</VisuallyHidden>
          </Button>
        ) : (
          '—'
        ),
    },
  ];

  const expandedRow = expanded ? rows.find((r) => r.refCode === expanded.refCode) : undefined;

  return (
    <div className="lc-an-page">
      <PageHeader
        title="リファラルリンク"
        description="流入経路ごとの URL を発行し、Pool・起動シナリオ・即時 push を設定します。"
        meta="集計と一覧は、サイドバーで選択中のアカウントに従います。"
        actions={
          <Button icon="plus" onClick={() => setEditing({ mode: 'create', draft: emptyDraft(pools) })}>
            新規リンク
          </Button>
        }
      />

      {notice && <Notification type="success" title={notice} onDismiss={() => setNotice(null)} />}
      {remove.error && (
        <Notification type="error" title="削除できませんでした" onDismiss={remove.reset}>
          <p>{remove.error}</p>
        </Notification>
      )}
      {optionsFailed && (
        <Notification type="warning" title="タグ・シナリオ・テンプレートの名前を読み込めませんでした" announce="none">
          <p>一覧の名前の欄が「—」になります。編集の選択肢も出ません。再読み込みしてください。</p>
        </Notification>
      )}

      <NavigationBusy />

      {loadFailed ? (
        <LoadFailure title="リンクを読み込めませんでした" description="リファラルリンクの取得に失敗しました。しばらくしてから、もう一度お試しください。" />
      ) : (
        <>
          <div className="lc-an-stats">
            <StatCard label="総友だち数" value={formatCount(totals.totalFriends)} unit="人" />
            <StatCard label="ref 経由" value={formatCount(totals.friendsWithRef)} unit="人" />
            <StatCard label="ref 不明" value={formatCount(totals.friendsWithoutRef)} unit="人" />
            <StatCard label="リンク数" value={formatCount(totals.linkCount)} unit="本" />
          </div>

          <section className="lc-an-section" aria-labelledby="inflow-list-title">
            <div className="lc-an-toolbar">
              <h2 className="lc-an-section__title" id="inflow-list-title">
                リンクの一覧
              </h2>
              <p className="lc-text-muted" role="status">
                {rows.length} リンク
                {totalRows !== rows.length && `（全 ${totalRows} 件中、選択中のアカウントの分）`}
              </p>
            </div>
            {rows.length === 0 ? (
              <EmptyState
                title="リファラルリンクがありません"
                description={
                  totalRows > 0
                    ? '選択中のアカウントに紐づくリファラルリンクはありません。'
                    : '「新規リンク」から作成してください。'
                }
                headingLevel={3}
                action={
                  <Button icon="plus" onClick={() => setEditing({ mode: 'create', draft: emptyDraft(pools) })}>
                    新規リンク
                  </Button>
                }
              />
            ) : (
              <>
                <DataTable
                  caption={`リファラルリンクの一覧（${rows.length}件、最新追加の新しい順）`}
                  hideCaption
                  columns={columns}
                  rows={rows}
                  rowKey={(r) => r.refCode}
                  rowClassName={(r) => (expanded?.refCode === r.refCode ? 'lc-an-inflow-row--open' : undefined)}
                />
                <details className="lc-an-details">
                  <summary className="lc-an-details__summary">表の見方</summary>
                  <dl className="lc-an-inflow-legend">
                    <dt>
                      <StatusBadge tone="success">Tracked Link</StatusBadge>
                    </dt>
                    <dd>計測リンク（tracked_links）として登録済み。クリックの計測とシナリオの起動が動きます。Pool の振り分けは持たず、モードは常に並走です。編集は MCP か API で行います。</dd>
                    <dt>
                      <StatusBadge tone="warning">未登録</StatusBadge>
                    </dt>
                    <dd>流入経路にも計測リンクにも無い ref（X Harness など外部が発行したもの）。流入の実績だけを数えます。「登録」で流入経路にでき、実績は引き継がれます。</dd>
                    <dt>Pool「未設定」</dt>
                    <dd>DB に Pool が無い経路。実行時は URL の ?pool= か、既定の Pool（slug が main）で振り分けられます。</dd>
                    <dt>モード</dt>
                    <dd>並走はアカウント標準の友だち追加時設定も動かします。上書きはこのリンクの設定だけを動かします。</dd>
                  </dl>
                </details>
              </>
            )}
          </section>

          {expanded && (
            <Card
              title={`「${expandedRow ? rowName(expandedRow) : expanded.refCode}」から追加した友だち（${expanded.friends.length}人）`}
              actions={
                <LinkButton href={refHref(null)} variant="tertiary" size="sm" icon="close">
                  閉じる
                </LinkButton>
              }
              className="lc-an-inflow-friends"
            >
              <div id="ref-friends" tabIndex={-1}>
                {expanded.failed ? (
                  <LoadFailure title="読み込めませんでした" headingLevel={3} />
                ) : expanded.friends.length === 0 ? (
                  <p className="lc-text-muted">この ref から追加した友だちはまだいません。</p>
                ) : (
                  <ul className="lc-an-list" role="list">
                    {expanded.friends.map((f) => (
                      <li key={f.id} className="lc-an-meta">
                        <Link href={`/admin/chats?friend=${encodeURIComponent(f.id)}` as Href}>{f.displayName ?? '(名前なし)'}</Link>
                        <span>追加 {formatDateTime(f.trackedAt)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Card>
          )}
        </>
      )}

      {editing && (
        <RouteDialog
          key={`${editing.mode}-${editing.draft.id ?? editing.draft.refCode}`}
          open
          mode={editing.mode}
          initial={editing.draft}
          options={{ ...options, pools }}
          onClose={() => setEditing(null)}
          onSaved={(name) => {
            setNotice(`「${name}」を${editing.mode === 'edit' ? '保存' : editing.mode === 'register' ? '登録' : '作成'}しました。`);
            setEditing(null);
          }}
        />
      )}

      <ConfirmDialog
        open={deleting !== null}
        title="リファラルリンクを削除しますか？"
        confirmLabel="削除する"
        danger
        pending={remove.pending}
        onConfirm={confirmDelete}
        onCancel={() => setDeleting(null)}
      >
        <p>
          「{deleting ? rowName(deleting) : ''}」（ref_code: {deleting?.refCode}）を削除します。この URL から友だち追加しても、Pool・シナリオ・タグの設定は動かなくなります。友だちの流入の記録は残ります。この操作は取り消せません。
        </p>
      </ConfirmDialog>
    </div>
  );
}
