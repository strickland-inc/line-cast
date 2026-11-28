// 編集画面の「概要・分析」タブ。loader が読んだ集計を、表と数字で出す（グラフは色だけに頼らず、数も必ず書く）。
import { useRouter } from '@void/react';
import { Avatar } from './Avatar';
import { Button, Card, DataTable, EmptyState, ErrorState, StatCard, StatusBadge, type DataTableColumn } from '../../index';
import { formatDate, formatDateTime, formatNumber, formatRate } from '../format';
import { formatClock } from './model';

export interface AnalyticsData {
  summary: {
    reservations: number;
    viewers: number;
    registeredAndJoined: number;
    watched5m: number;
    watched15m: number;
    completed: number;
    avgWatchedSeconds: number;
    ctaClicks: number;
    formSubmissions: number;
  };
  daily: Array<{ date: unknown; reservations: unknown; viewers: unknown; ctaClicks: unknown; formSubmissions: unknown }>;
  participants: Array<{
    friendId: unknown;
    friendName: unknown;
    pictureUrl: unknown;
    sessions: unknown;
    latestWatchedSeconds: unknown;
    ctaClickedAt: unknown;
    registered: boolean;
    formSubmittedAt: unknown;
  }>;
  sessions: Array<{ sessionStartAt: unknown; viewers: unknown; avgWatchedSeconds: unknown; ctaClicks: unknown }>;
  dropoff: Array<{ bucketStart: unknown; viewers: unknown }>;
  formFunnel: {
    ctaImpressions: number;
    ctaClicks: number;
    formOpens: number;
    formStarts: number;
    submitAttempts: number;
    submitSuccesses: number;
    submitErrors: number;
    fieldCompletions: Array<{ fieldName: unknown; users: unknown }>;
  };
}

export interface UserCommentRow {
  id: string;
  friendName: string | null;
  sessionStartAt: number;
  atSeconds: number;
  body: string;
  createdAt: string;
}

const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v ?? 0) || 0);
const s = (v: unknown): string => (typeof v === 'string' ? v : '');
const fromEpoch = (sec: number) => formatDateTime(new Date(sec * 1000).toISOString());

const FIELD_LABELS: Record<string, string> = {
  name: 'お名前',
  company: '会社名・屋号',
  annual_revenue: '年商規模',
  budget: '予算感',
  ai_goal: '改善したいこと',
  meeting_date_1: '第1希望日',
  meeting_time_1: '第1希望時刻',
  meeting_date_2: '第2希望日',
  meeting_time_2: '第2希望時刻',
  meeting_date_3: '第3希望日',
  meeting_time_3: '第3希望時刻',
};

function Bar({ value, max }: { value: number; max: number }) {
  const width = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <span className="lc-wb-bar" aria-hidden="true">
      <span className="lc-wb-bar__fill" style={{ inlineSize: `${width}%` }} />
    </span>
  );
}

interface StageRow {
  key: string;
  label: string;
  value: number;
  /** 割合の分母の説明 */
  base: number;
}

function stageColumns(baseLabel: string, max: number): DataTableColumn<StageRow>[] {
  return [
    { key: 'label', header: '段階', rowHeader: true, cell: (r) => r.label },
    { key: 'value', header: '人数（人）', align: 'end', cell: (r) => formatNumber(r.value) },
    { key: 'rate', header: baseLabel, align: 'end', cell: (r) => (r.base > 0 ? formatRate(r.value / r.base) : '—') },
    { key: 'bar', header: '全体に対する長さ', cell: (r) => <Bar value={r.value} max={max} /> },
  ];
}

export interface AnalyticsPanelProps {
  analytics: AnalyticsData | null;
  userComments: UserCommentRow[] | null;
}

export function AnalyticsPanel({ analytics, userComments }: AnalyticsPanelProps) {
  const router = useRouter();
  if (!analytics) {
    return (
      <ErrorState
        title="分析データを読み込めませんでした"
        description="時間をおいて、もう一度読み込んでください。続く場合は管理者に伝えてください。"
        action={
          <Button variant="secondary" onClick={() => void router.refresh()}>
            再読み込み
          </Button>
        }
      />
    );
  }
  const { summary: sum, formFunnel: ff } = analytics;
  const funnelStages: StageRow[] = [
    { key: 'imp', label: 'CTA の表示', value: ff.ctaImpressions, base: ff.ctaImpressions },
    { key: 'click', label: 'CTA のクリック', value: ff.ctaClicks, base: ff.ctaImpressions },
    { key: 'open', label: 'フォームを開く', value: ff.formOpens, base: ff.ctaImpressions },
    { key: 'start', label: '入力開始', value: ff.formStarts, base: ff.ctaImpressions },
    { key: 'attempt', label: '送信の試行', value: ff.submitAttempts, base: ff.ctaImpressions },
    { key: 'ok', label: '送信の成功', value: ff.submitSuccesses, base: ff.ctaImpressions },
    { key: 'err', label: '送信のエラー', value: ff.submitErrors, base: ff.ctaImpressions },
  ];
  const joinStages: StageRow[] = [
    { key: 'v', label: '参加', value: sum.viewers, base: sum.viewers },
    { key: '5', label: '5 分視聴', value: sum.watched5m, base: sum.viewers },
    { key: 'cta', label: 'CTA のクリック', value: sum.ctaClicks, base: sum.viewers },
    { key: 'form', label: 'フォーム送信', value: sum.formSubmissions, base: sum.viewers },
  ];
  const daily = analytics.daily.slice(-14).map((d) => ({
    date: s(d.date),
    reservations: n(d.reservations),
    viewers: n(d.viewers),
    ctaClicks: n(d.ctaClicks),
    formSubmissions: n(d.formSubmissions),
  }));
  const dropoff = analytics.dropoff.map((d) => ({ start: n(d.bucketStart), viewers: n(d.viewers) }));
  const maxDrop = Math.max(1, ...dropoff.map((d) => d.viewers));
  const sessions = analytics.sessions.map((x) => ({
    start: n(x.sessionStartAt),
    viewers: n(x.viewers),
    avg: n(x.avgWatchedSeconds),
    ctaClicks: n(x.ctaClicks),
  }));
  const participants = analytics.participants.slice(0, 16);
  const fields = ff.fieldCompletions.map((f) => ({ name: s(f.fieldName), users: n(f.users) }));

  return (
    <div className="lc-stack lc-stack--lg">
      <section className="lc-stack" aria-labelledby="wb-metrics">
        <h2 className="lc-wb-heading" id="wb-metrics">
          指標
        </h2>
        <div className="lc-wb-metrics">
          <StatCard label="予約" value={formatNumber(sum.reservations)} unit="人" />
          <StatCard label="視聴者" value={formatNumber(sum.viewers)} unit="人" />
          <StatCard label="予約して参加" value={formatNumber(sum.registeredAndJoined)} unit="人" note={`予約者の ${sum.reservations > 0 ? formatRate(sum.registeredAndJoined / sum.reservations) : '—'}`} />
          <StatCard label="5 分視聴" value={formatNumber(sum.watched5m)} unit="人" note={`視聴者の ${sum.viewers > 0 ? formatRate(sum.watched5m / sum.viewers) : '—'}`} />
          <StatCard label="15 分視聴" value={formatNumber(sum.watched15m)} unit="人" note={`視聴者の ${sum.viewers > 0 ? formatRate(sum.watched15m / sum.viewers) : '—'}`} />
          <StatCard label="完走（長さの 90% 以上）" value={formatNumber(sum.completed)} unit="人" note={`視聴者の ${sum.viewers > 0 ? formatRate(sum.completed / sum.viewers) : '—'}`} />
          <StatCard label="平均視聴時間" value={formatClock(sum.avgWatchedSeconds)} unit="（分:秒）" />
          <StatCard label="CTA のクリック" value={formatNumber(sum.ctaClicks)} unit="人" />
          <StatCard label="フォーム送信" value={formatNumber(sum.formSubmissions)} unit="人" />
        </div>
      </section>

      <Card title="CTA から相談完了まで" headingLevel={2}>
        <div className="lc-stack">
          <p>CTA の表示を 100% として、各段階まで進んだ人の割合を示します。追客の設定を有効にした日より後の動きだけを数えます。</p>
          <DataTable
            caption="CTA から相談完了までの人数"
            columns={stageColumns('CTA の表示に対する割合', Math.max(1, ...funnelStages.map((x) => x.value)))}
            rows={funnelStages}
            rowKey={(r) => r.key}
            dense
          />
          <DataTable
            caption="入力欄ごとの入力を終えた人数"
            columns={[
              { key: 'name', header: '入力欄', rowHeader: true, cell: (r) => FIELD_LABELS[r.name] ?? r.name },
              { key: 'users', header: '人数（人）', align: 'end', cell: (r) => formatNumber(r.users) },
            ]}
            rows={fields}
            rowKey={(r) => r.name}
            empty="入力を終えた欄の記録がまだありません。"
            dense
          />
        </div>
      </Card>

      <Card title="参加の流れ" headingLevel={2}>
        <DataTable
          caption="参加から相談完了までの人数"
          columns={stageColumns('視聴者に対する割合', Math.max(1, ...joinStages.map((x) => x.value)))}
          rows={joinStages}
          rowKey={(r) => r.key}
          dense
        />
      </Card>

      <Card title="日別の参加ペース" headingLevel={2}>
        <DataTable
          caption="日別の予約、参加、CTA のクリック、フォーム送信（直近 14 日）"
          columns={[
            { key: 'date', header: '日付', rowHeader: true, cell: (r) => formatDate(r.date) },
            { key: 'reservations', header: '予約（人）', align: 'end', cell: (r) => formatNumber(r.reservations) },
            { key: 'viewers', header: '参加（人）', align: 'end', cell: (r) => formatNumber(r.viewers) },
            { key: 'ctaClicks', header: 'CTA のクリック（人）', align: 'end', cell: (r) => formatNumber(r.ctaClicks) },
            { key: 'formSubmissions', header: 'フォーム送信（人）', align: 'end', cell: (r) => formatNumber(r.formSubmissions) },
          ]}
          rows={daily}
          rowKey={(r) => r.date}
          empty="まだ動きの記録がありません。"
          dense
        />
      </Card>

      <Card title="最近の参加者" headingLevel={2}>
        <DataTable
          caption="最近の参加者（新しい順に 16 人まで）"
          columns={[
            {
              key: 'name',
              header: '名前',
              rowHeader: true,
              cell: (r) => (
                <span className="lc-cluster lc-cluster--sm">
                  <Avatar name={s(r.friendName)} pictureUrl={s(r.pictureUrl) || null} />
                  <span>{s(r.friendName) || '名前なし'}</span>
                </span>
              ),
            },
            { key: 'sessions', header: '参加回数（回）', align: 'end', cell: (r) => formatNumber(n(r.sessions)) },
            { key: 'watched', header: '最新の視聴（分:秒）', align: 'end', cell: (r) => formatClock(n(r.latestWatchedSeconds)) },
            { key: 'cta', header: 'CTA を押した日時', cell: (r) => formatDateTime(s(r.ctaClickedAt)) },
            { key: 'form', header: 'フォーム送信の日時', cell: (r) => formatDateTime(s(r.formSubmittedAt)) },
            {
              key: 'registered',
              header: '予約',
              cell: (r) => <StatusBadge tone={r.registered ? 'success' : 'neutral'}>{r.registered ? '予約済み' : '予約なし'}</StatusBadge>,
            },
          ]}
          rows={participants}
          rowKey={(r) => s(r.friendId)}
          empty="まだ参加者がいません。"
          dense
        />
      </Card>

      <Card title="視聴維持と回ごとの詳細" headingLevel={2}>
        <div className="lc-stack">
          <DataTable
            caption="離脱した位置の分布（10 分ごと）"
            columns={[
              { key: 'start', header: '離脱した位置', rowHeader: true, cell: (r) => `${Math.floor(r.start / 60)} 分〜${Math.floor(r.start / 60) + 10} 分` },
              { key: 'viewers', header: '人数（人）', align: 'end', cell: (r) => formatNumber(r.viewers) },
              { key: 'bar', header: '全体に対する長さ', cell: (r) => <Bar value={r.viewers} max={maxDrop} /> },
            ]}
            rows={dropoff}
            rowKey={(r) => String(r.start)}
            empty="まだ視聴の記録がありません。"
            dense
          />
          <DataTable
            caption="回ごとの視聴者数と平均視聴時間"
            columns={[
              { key: 'start', header: '開始', rowHeader: true, cell: (r) => fromEpoch(r.start) },
              { key: 'viewers', header: '視聴者（人）', align: 'end', cell: (r) => formatNumber(r.viewers) },
              { key: 'avg', header: '平均視聴（分:秒）', align: 'end', cell: (r) => formatClock(r.avg) },
              { key: 'cta', header: 'CTA のクリック（人）', align: 'end', cell: (r) => formatNumber(r.ctaClicks) },
            ]}
            rows={sessions}
            rowKey={(r) => String(r.start)}
            empty="まだ回の記録がありません。"
            dense
          />
        </div>
      </Card>

      <Card title="視聴者のコメント" headingLevel={2}>
        {userComments === null ? (
          <ErrorState title="コメントを読み込めませんでした" description="もう一度読み込んでください。" />
        ) : userComments.length === 0 ? (
          <EmptyState title="コメントはまだありません" description="視聴者が書き込むと、新しい順にここへ並びます。" headingLevel={3} />
        ) : (
          <DataTable
            caption="視聴者のコメント（新しい順に 200 件まで）"
            columns={[
              { key: 'at', header: '書き込み', rowHeader: true, cell: (r) => formatDateTime(r.createdAt) },
              { key: 'name', header: '名前', cell: (r) => r.friendName ?? '名前なし' },
              { key: 'pos', header: '動画の位置（分:秒）', align: 'end', cell: (r) => formatClock(r.atSeconds) },
              { key: 'session', header: '回', cell: (r) => fromEpoch(r.sessionStartAt) },
              { key: 'body', header: 'コメント', cell: (r) => r.body },
            ]}
            rows={userComments}
            rowKey={(r) => r.id}
            dense
          />
        )}
      </Card>
    </div>
  );
}
