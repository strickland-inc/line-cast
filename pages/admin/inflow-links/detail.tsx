// /admin/inflow-links/detail?id=。リファラルリンク1本のファネル（クリック → 友だち追加 → フォーム送信 → CV）と公開 URL。
import '../../../src/styles/pages/analytics.css';
import { Card, EmptyState, LinkButton, PageHeader, StatCard, StatusBadge, type Crumb } from '../../../src/ui';
import { BarChart } from '../../../src/ui/analytics/BarChart';
import { CopyField } from '../../../src/ui/analytics/CopyField';
import { formatCount, formatRate } from '../../../src/ui/analytics/format';
import { LoadFailure } from '../../../src/ui/analytics/PageStates';
import type { Props } from './detail.server';

const BREADCRUMBS: Crumb[] = [{ label: 'リファラルリンク', href: '/admin/inflow-links' }, { label: '詳細' }];

function BackLink() {
  return (
    <LinkButton href="/admin/inflow-links" variant="tertiary" icon="chevron-left">
      一覧に戻る
    </LinkButton>
  );
}

export default function InflowLinkDetailPage({ state, route, funnel, publicUrl }: Props) {
  if (state !== 'ok' || !route) {
    const message =
      state === 'missing'
        ? { title: 'リンクが指定されていません', description: 'id クエリパラメータが必要です。一覧から開き直してください。' }
        : state === 'notFound'
          ? { title: 'リンクが見つかりません', description: '削除されたか、URL が間違っています。' }
          : null;
    return (
      <div className="lc-an-page">
        <PageHeader title="リファラルリンクの詳細" breadcrumbs={BREADCRUMBS} />
        {message ? (
          <EmptyState title={message.title} description={message.description} icon="warning" action={<BackLink />} />
        ) : (
          <LoadFailure title="リンクの取得に失敗しました" />
        )}
      </div>
    );
  }

  const steps = funnel
    ? [
        { key: 'click', label: 'クリック', value: funnel.click_count },
        { key: 'friend_add', label: '友だち追加', value: funnel.friend_add_count },
        { key: 'form', label: 'フォーム送信', value: funnel.form_submission_count },
        { key: 'cv', label: 'コンバージョン', value: funnel.cv_count },
      ]
    : [];
  const chartData = steps.map((s, i) => ({
    ...s,
    note: i === 0 ? undefined : `前段比 ${formatRate(s.value, steps[i - 1]!.value)}`,
  }));

  return (
    <div className="lc-an-page">
      <PageHeader
        title={route.name}
        description={
          <>
            ref_code: <span className="lc-an-mono">{route.refCode}</span>
          </>
        }
        breadcrumbs={BREADCRUMBS}
        meta={
          <span className="lc-an-meta">
            {route.isActive ? <StatusBadge tone="success">有効</StatusBadge> : <StatusBadge tone="neutral">停止中</StatusBadge>}
            <span>{route.runAccountFriendAddScenarios ? 'モード：並走' : 'モード：上書き'}</span>
            <span>ファネルの数は全アカウントの合計です。</span>
          </span>
        }
        actions={<BackLink />}
      />

      {funnel && (
        <section className="lc-an-section" aria-labelledby="funnel-title">
          <h2 className="lc-an-section__title" id="funnel-title">
            ファネル
          </h2>
          <div className="lc-an-stats">
            {chartData.map((s) => (
              <StatCard key={s.key} label={s.label} value={formatCount(s.value)} unit="件" note={s.note} />
            ))}
          </div>
          <div className="lc-an-inflow-funnel">
            <BarChart
            title="クリックから CV までの到達数"
            data={chartData}
            labelHeader="段階"
            valueHeader="件数"
            noteHeader="前段比"
            formatValue={(n) => `${formatCount(n)}件`}
            description="クリックは OAuth・LIFF まで進んだ流入の数、友だち追加はこの ref で最初に友だちになった人の数です。フォーム送信と CV はその友だちの件数です。"
            />
          </div>
        </section>
      )}

      <Card title="公開 URL">
        <CopyField label="このリンクの URL" value={publicUrl ?? ''} hint="この URL を広告や SNS に貼ると、流入元がこのリンクとして記録されます。" />
      </Card>
    </div>
  );
}
