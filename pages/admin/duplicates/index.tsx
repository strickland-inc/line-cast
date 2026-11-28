// /admin/duplicates。アカウント間の友だちの重複と配信コストの浪費。
import '../../../src/styles/pages/analytics.css';
import { useEffect, useState } from 'react';
import {
  Button,
  DataTable,
  EmptyState,
  Notification,
  PageHeader,
  StatCard,
  VisuallyHidden,
  type DataTableColumn,
} from '../../../src/ui';
import { formatCount, formatElapsed, formatRate, formatYen, machineDateTime, toEpochMs } from '../../../src/ui/analytics/format';
import { LoadFailure, NavigationBusy } from '../../../src/ui/analytics/PageStates';
import { useServerAction } from '../../../src/ui/analytics/useServerAction';
import type { Props } from './index.server';

type Stats = NonNullable<Props['stats']>;
type AccountRow = Stats['perAccount'][number];

/** 「N分前に計算」を1分ごとに進める（API は呼び直さない） */
function useMinuteClock(initial: number): number {
  const [now, setNow] = useState(initial);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function OverlapMatrix({ stats }: { stats: Stats }) {
  const accounts = stats.perAccount;
  const overlap = new Map(stats.pairwiseOverlap.map((p) => [`${p.fromAccountId}→${p.toAccountId}`, p.overlap]));
  const columns: DataTableColumn<AccountRow>[] = [
    { key: 'row', header: '行のアカウント ＼ 列のアカウント', rowHeader: true, cell: (r) => r.accountName },
    ...accounts.map((col) => ({
      key: col.accountId,
      header: col.accountName,
      align: 'end' as const,
      cell: (row: AccountRow) => {
        if (row.accountId === col.accountId) {
          return (
            <>
              —<VisuallyHidden>（同じアカウント）</VisuallyHidden>
            </>
          );
        }
        const n = overlap.get(`${row.accountId}→${col.accountId}`) ?? 0;
        return (
          <span className="lc-an-matrix-cell">
            <span className="lc-an-num">{formatCount(n)}人</span>
            <span className="lc-an-num lc-text-muted">{formatRate(n, row.friends)}</span>
          </span>
        );
      },
    })),
  ];
  return (
    <section className="lc-an-section" aria-labelledby="dup-matrix-title">
      <h2 className="lc-an-section__title" id="dup-matrix-title">
        アカウント間 重複マトリックス
      </h2>
      <p className="lc-text-muted">行のアカウントの友だちのうち、列のアカウントにもいる人数と、行のアカウントの友だちに占める割合です。</p>
      <DataTable
        caption="アカウント間の重複（行のアカウントの友だちのうち、列のアカウントにもいる人数）"
        hideCaption
        columns={columns}
        rows={accounts}
        rowKey={(r) => r.accountId}
        dense
      />
    </section>
  );
}

export default function DuplicatesPage({ stats, loadFailed, nowMs }: Props) {
  const now = useMinuteClock(nowMs);
  const refresh = useServerAction();
  const [refreshed, setRefreshed] = useState(false);

  const onRefresh = async () => {
    setRefreshed(false);
    if (await refresh.run('/admin/duplicates?refresh')) setRefreshed(true);
  };

  const columns: DataTableColumn<AccountRow>[] = [
    { key: 'accountName', header: 'アカウント', rowHeader: true, cell: (r) => r.accountName },
    { key: 'friends', header: '友だち数', align: 'end', cell: (r) => <span className="lc-an-num">{formatCount(r.friends)}</span> },
    { key: 'dups', header: 'うち重複', align: 'end', cell: (r) => <span className="lc-an-num">{formatCount(r.dups)}</span> },
    { key: 'dupRate', header: '重複率', align: 'end', cell: (r) => <span className="lc-an-num">{formatRate(r.dups, r.friends)}</span> },
  ];

  return (
    <div className="lc-an-page">
      <PageHeader
        title="重複検出"
        description="複数アカウントに重複している友だちを把握し、配信コストの無駄を減らす。"
        meta="全アカウント横断の集計です（サイドバーで選んだアカウントでは絞りません）。フォロー中の友だちを、有効なアカウントだけで数えます。"
        actions={
          !loadFailed && (
            <Button variant="secondary" icon="refresh" onClick={() => void onRefresh()} loading={refresh.pending} loadingText="再計算中">
              再計算
            </Button>
          )
        }
      />

      {refresh.error && (
        <Notification type="error" title="再計算に失敗しました" onDismiss={refresh.reset}>
          <p>{refresh.error} 表示しているのは前回の集計です。</p>
        </Notification>
      )}
      {refreshed && !refresh.error && <Notification type="success" title="集計を取り直しました" onDismiss={() => setRefreshed(false)} />}

      <NavigationBusy />

      {loadFailed || !stats ? (
        <LoadFailure title="集計を取得できませんでした" />
      ) : stats.perAccount.length === 0 ? (
        <EmptyState title="アカウントが登録されていません" description="LINE アカウントを登録すると、アカウント間の重複を数えます。" />
      ) : (
        <>
          <section className="lc-an-section" aria-labelledby="dup-summary-title">
            <div className="lc-an-toolbar">
              <h2 className="lc-an-section__title" id="dup-summary-title">
                集計
              </h2>
              <p className="lc-an-toolbar__end lc-text-muted">
                <time dateTime={machineDateTime(stats.computedAt)}>{formatElapsed(toEpochMs(stats.computedAt), now)}</time>に計算
              </p>
            </div>
            <div className="lc-an-stats">
              <StatCard label="友だち総数" value={formatCount(stats.totalFollowing)} unit="人" note="全アカウントの合計" />
              <StatCard label="ユニーク人数" value={formatCount(stats.uniquePeople)} unit="人" note="同じ人を1人と数えた数" />
              <StatCard label="余分な配信回数" value={formatCount(stats.friendDups)} unit="通" note="重複ぶんの送信" />
              <StatCard
                label="1配信あたり浪費"
                value={formatYen(stats.wastedPerBroadcastYen)}
                note={`¥${formatCount(stats.msgUnitYen)}/通 換算`}
              />
            </div>
            <p className="lc-an-dup-waste">
              月10本配信なら約 <strong className="lc-an-num">{formatYen(stats.wastedPerBroadcastYen * 10)}</strong> の浪費です。
            </p>
          </section>

          <section className="lc-an-section" aria-labelledby="dup-accounts-title">
            <h2 className="lc-an-section__title" id="dup-accounts-title">
              アカウント別ブレイクダウン
            </h2>
            <DataTable
              caption="アカウント別の友だち数と重複"
              hideCaption
              columns={columns}
              rows={stats.perAccount}
              rowKey={(r) => r.accountId}
            />
          </section>

          {stats.perAccount.length >= 2 && <OverlapMatrix stats={stats} />}
        </>
      )}
    </div>
  );
}
