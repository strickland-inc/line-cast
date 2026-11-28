// /admin/users。アカウントをまたいだ同じ人を1行にまとめ、重複の量と各人の X・メール・電話を見る。読み取り専用。
import '../../../src/styles/pages/settings.css';
import { useRouter } from '@void/react';
import { useState, type FormEvent } from 'react';
import type { Href } from 'void/routes';
import { Button, Checkbox, ErrorState, PageHeader, Pagination, Select, StatCard, TextField } from '../../../src/ui';
import { PageNoticeBanner, formatJstDateTime } from '../../../src/ui/booking';
import { UsersTable } from '../../../src/ui/settings/UsersTable';
import { useSettingsAction } from '../../../src/ui/settings/useSettingsAction';
import type { Props } from './index.server';

function usersHref(filters: { q: string; onlyDups: boolean; account: string }, page: number): Href {
  const params = new URLSearchParams();
  if (filters.q) params.set('q', filters.q);
  if (filters.onlyDups) params.set('onlyDups', '1');
  if (filters.account) params.set('account', filters.account);
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  return (query ? `/admin/users?${query}` : '/admin/users') as Href;
}

function percent(part: number, whole: number): string {
  if (whole <= 0) return '0%';
  return `${((part / whole) * 100).toFixed(1)}%`;
}

export default function UsersPage({ filters, accounts, stats, total, page, pageSize, rows, computedAt, loadError }: Props) {
  const router = useRouter();
  const [q, setQ] = useState(filters.q);
  const [onlyDups, setOnlyDups] = useState(filters.onlyDups);
  const [account, setAccount] = useState(filters.account);
  const action = useSettingsAction();
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);

  // 条件を変えたら1ページ目に戻す
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void router.visit(usersHref({ q: q.trim(), onlyDups, account }, 1) as never);
  };

  return (
    <div className="lc-stack">
      <PageHeader
        title="ユーザー一覧"
        description="全アカウントの友だちを、同じ人ごとに1行にまとめて表示します。サイドバーで選んだアカウントでは絞りません。"
        meta={computedAt ? `集計日時: ${formatJstDateTime(computedAt)}（5分間は同じ集計を使います）` : undefined}
        actions={
          <Button
            variant="secondary"
            icon="refresh"
            loading={action.pending === 'recalculate'}
            loadingText="再計算中"
            onClick={() => action.run('recalculate', '/admin/users?recalculate', { success: '集計を取り直しました' })}
          >
            再計算
          </Button>
        }
      />
      <PageNoticeBanner notice={action.notice} onDismiss={action.clearNotice} />
      {loadError ? (
        <ErrorState title="取得に失敗しました" description="しばらくしてから、もう一度お試しください。" />
      ) : (
        <>
          {stats && (
            <section aria-labelledby="users-stats-title" className="lc-stack lc-stack--sm">
              <h2 id="users-stats-title" className="lc-settings-section-title">
                重複の集計
              </h2>
              <div className="lc-grid">
                <StatCard label="友だち総数" value={stats.totalFollowing.toLocaleString('ja-JP')} unit="行" note="有効なアカウントでフォロー中の行" />
                <StatCard label="ユニーク人数" value={stats.uniquePeople.toLocaleString('ja-JP')} unit="人" />
                <StatCard label="余分な行数" value={stats.friendDups.toLocaleString('ja-JP')} unit="行" note="同じ人が複数のアカウントにいる分" />
                <StatCard label="余分率" value={percent(stats.friendDups, stats.totalFollowing)} note="友だち総数のうち余分な行の割合" />
              </div>
            </section>
          )}
          <section aria-labelledby="users-list-title" className="lc-stack lc-stack--sm">
            <h2 id="users-list-title" className="lc-settings-section-title">
              ユーザー
            </h2>
            <form className="lc-settings-filters" role="search" aria-label="ユーザーの絞り込み" onSubmit={submit}>
              <TextField
                label="検索"
                type="search"
                name="q"
                hint="名前・X・メール・電話・LINE の userId"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              <Select
                label="LINE アカウント"
                name="account"
                placeholder="全アカウント"
                options={accounts.map((a) => ({ value: a.id, label: a.name }))}
                value={account}
                onChange={(e) => setAccount(e.target.value)}
              />
              <Checkbox label="重複のみ" name="onlyDups" checked={onlyDups} onChange={(e) => setOnlyDups(e.target.checked)} />
              <Button type="submit" icon="search">
                絞り込む
              </Button>
            </form>
            <UsersTable rows={rows} />
            <Pagination
              page={page}
              totalPages={totalPages}
              hrefFor={(p) => usersHref(filters, p)}
              label="ユーザー一覧のページ送り"
              summary={`${total.toLocaleString('ja-JP')} 件中 ${from}〜${to} 件（${page} / ${totalPages} ページ）`}
            />
          </section>
        </>
      )}
    </div>
  );
}
