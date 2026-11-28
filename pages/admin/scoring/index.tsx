// /admin/scoring（マイル）。付与ルールの調整と、同じ人をまとめた保有マイルのランキング。
import '../../../src/styles/pages/analytics.css';
import { useRouter } from '@void/react';
import { useState } from 'react';
import {
  Button,
  DataTable,
  EmptyState,
  Notification,
  PageHeader,
  Pagination,
  StatCard,
  StatusBadge,
  TextField,
  type DataTableColumn,
} from '../../../src/ui';
import { formatCount, formatDateTime, machineDateTime } from '../../../src/ui/analytics/format';
import { LoadFailure, NavigationBusy } from '../../../src/ui/analytics/PageStates';
import { QueryForm, withQuery } from '../../../src/ui/analytics/QueryForm';
import { commitmentLevel } from '../../../src/ui/analytics/scoring-labels';
import { RuleCard } from '../../../src/ui/analytics/scoring-rule-card';
import type { Props } from './index.server';

type Member = Props['overview']['members'][number];

function MemberCell({ m }: { m: Member }) {
  return (
    <span className="lc-an-member">
      {m.pictureUrl ? (
        <img className="lc-an-member__avatar" src={m.pictureUrl} alt="" width={36} height={36} loading="lazy" />
      ) : (
        <span className="lc-an-member__avatar lc-an-member__avatar--initial" aria-hidden="true">
          {m.displayName.slice(0, 1)}
        </span>
      )}
      <span className="lc-an-member__text">
        <span className="lc-an-member__name">{m.displayName}</span>
        <span className="lc-an-member__sub">アクション {formatCount(m.actionCount)}件</span>
      </span>
    </span>
  );
}

function Breakdown({ m }: { m: Member }) {
  const items: Array<[string, string]> = [
    ['メッセージ', formatCount(m.messageCount)],
    ['リンク', formatCount(m.linkClickCount)],
    ['フォーム', formatCount(m.formCount)],
    ['予約', formatCount(m.bookingCount)],
    ['ウェビナー', formatCount(m.webinarCount)],
    ['Instagram', formatCount(m.instagramCount)],
    ['継続', `${formatCount(m.followingDays)}日`],
  ];
  if (m.unfollowCount > 0) items.push(['再フォロー', `${formatCount(m.unfollowCount)}回`]);
  if (m.qualityReferralCount > 0) {
    items.push(['良質紹介', `${formatCount(m.qualityReferralCount)}人・${formatCount(m.referralMiles)}mile`]);
  }
  return (
    <dl className="lc-an-breakdown">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd className="lc-an-num">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function ScoringPage({ overview, rules, loadFailed, q, page, pageSize, canManage, accountName }: Props) {
  const router = useRouter();
  const [notice, setNotice] = useState<string | null>(null);
  const { summary, members, pagination } = overview;
  const totalPages = Math.max(1, Math.ceil(pagination.total / pageSize));
  const offset = (page - 1) * pageSize;
  const scope = accountName ? `選択中のアカウント「${accountName}」` : 'LINE アカウント（未登録）';

  const columns: DataTableColumn<Member>[] = [
    { key: 'rank', header: '順位', align: 'center', cell: (m) => <span className="lc-an-num">{offset + members.indexOf(m) + 1}</span> },
    { key: 'user', header: 'ユーザー', rowHeader: true, cell: (m) => <MemberCell m={m} /> },
    {
      key: 'accounts',
      header: '接続アカウント',
      cell: (m) => (
        <ul className="lc-an-chips" role="list">
          {m.accountNames.slice(0, 3).map((name) => (
            <li key={name} className="lc-an-chip">
              {name}
            </li>
          ))}
          {m.accountCount > 3 && <li className="lc-an-chip lc-an-chip--more">ほか{m.accountCount - 3}件</li>}
        </ul>
      ),
    },
    {
      key: 'available',
      header: '保有マイル',
      align: 'end',
      cell: (m) => (
        <span className="lc-an-miles">
          <span className="lc-an-miles__value lc-an-num">{formatCount(m.available)}</span>
          {m.pending > 0 && <span className="lc-an-miles__pending lc-an-num">保留 {formatCount(m.pending)}</span>}
        </span>
      ),
    },
    {
      key: 'commitment',
      header: 'コミット',
      cell: (m) => {
        const level = commitmentLevel(m.actionCount, m.available);
        return (
          <StatusBadge tone={level.tone} icon="dot">
            {level.label}
          </StatusBadge>
        );
      },
    },
    { key: 'breakdown', header: '行動内訳', cell: (m) => <Breakdown m={m} /> },
    {
      key: 'last',
      header: '最終行動',
      cell: (m) =>
        m.lastActivityAt ? (
          <time className="lc-an-nowrap" dateTime={machineDateTime(m.lastActivityAt)}>
            {formatDateTime(m.lastActivityAt)}
          </time>
        ) : (
          '—'
        ),
    },
  ];

  return (
    <div className="lc-an-page">
      <PageHeader
        title="マイル"
        description="行動が、そのまま顧客との資産になる。マイルの付与ルールを調整し、ユーザーごとの保有マイルと行動量を見る。"
        meta={`${scope}の友だちで、同じユーザーを1人にまとめてマイルと行動量を表示しています。対象のアカウントはサイドバーで切り替えます。`}
        actions={
          <Button variant="secondary" icon="refresh" onClick={() => void router.refresh()}>
            再読み込み
          </Button>
        }
      />

      {notice && <Notification type="success" title={notice} onDismiss={() => setNotice(null)} />}

      <NavigationBusy />

      {loadFailed ? (
        <LoadFailure title="マイルデータを読み込めませんでした" />
      ) : (
        <>
          <section className="lc-an-section" aria-labelledby="mileage-summary-title">
            <h2 className="lc-an-section__title" id="mileage-summary-title">
              集計
            </h2>
            <div className="lc-an-stats">
              <StatCard label="マイル対象者" value={formatCount(summary.totalMembers)} unit="人" />
              <StatCard label="保有マイル合計" value={formatCount(summary.totalAvailable)} unit="mile" />
              <StatCard label="30日アクティブ" value={formatCount(summary.activeMembers30d)} unit="人" />
              <StatCard label="記録済みアクション" value={formatCount(summary.totalActions)} unit="件" />
              <StatCard label="反映待ち" value={formatCount(summary.queuedEvents)} unit="件" />
            </div>
          </section>

          <section className="lc-an-section" aria-labelledby="mileage-rules-title">
            <h2 className="lc-an-section__title" id="mileage-rules-title">
              マイル付与ルール
            </h2>
            <p className="lc-text-muted">
              付与数を変更すると、変更後に発生した行動から新しい値が使われます。
              {!canManage && ' ルールの変更は、オーナーか管理者だけができます。'}
            </p>
            {rules.length === 0 ? (
              <EmptyState title="マイル付与ルールがありません" description="ルールは API か MCP から作成します。" headingLevel={3} />
            ) : (
              <ul className="lc-an-rules" role="list">
                {rules.map((rule) => (
                  <RuleCard key={rule.id} rule={rule} canManage={canManage} onSaved={setNotice} />
                ))}
              </ul>
            )}
          </section>

          <section className="lc-an-section" aria-labelledby="mileage-ranking-title">
            <div className="lc-an-toolbar">
              <div>
                <h2 className="lc-an-section__title" id="mileage-ranking-title">
                  マイル・コミットランキング
                </h2>
                <p className="lc-text-muted">同じ人が複数アカウントにいる場合は1人にまとめています。</p>
              </div>
              <p className="lc-an-toolbar__end lc-an-num">{formatCount(pagination.total)}人</p>
            </div>
            <QueryForm label="ユーザーの検索">
              <TextField label="ユーザー検索" name="q" type="search" defaultValue={q} hint="名前の一部で探します。" />
              <Button type="submit" variant="secondary" icon="search">
                検索
              </Button>
              {q && (
                <Button
                  variant="tertiary"
                  onClick={() => void router.visit(withQuery(router.path, router.query, { q: null, page: null }))}
                >
                  検索を解除
                </Button>
              )}
            </QueryForm>
            {members.length === 0 ? (
              <EmptyState title="該当するユーザーがいません" description="検索条件を変えてお試しください。" headingLevel={3} />
            ) : (
              <>
                <DataTable
                  caption={`マイル・コミットランキング（${page} / ${totalPages}ページ）`}
                  hideCaption
                  columns={columns}
                  rows={members}
                  rowKey={(m) => m.identityKey}
                  dense
                />
                <Pagination
                  page={page}
                  totalPages={totalPages}
                  label="ランキングのページ送り"
                  summary={`${page} / ${totalPages}ページ（${formatCount(offset + 1)}〜${formatCount(offset + members.length)}人 / 全${formatCount(pagination.total)}人）`}
                  hrefFor={(p) => withQuery(router.path, router.query, { page: p === 1 ? null : String(p) })}
                />
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
