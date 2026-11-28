// /admin/conversions。CV ポイントの定義と、ポイントごとの CV 数・売上。
import '../../../src/styles/pages/analytics.css';
import { useRouter } from '@void/react';
import { useState, type FormEvent } from 'react';
import {
  Button,
  Card,
  ConfirmDialog,
  DataTable,
  EmptyState,
  Notification,
  PageHeader,
  Select,
  StatCard,
  StatusBadge,
  TextField,
  type DataTableColumn,
} from '../../../src/ui';
import { formatCount, formatDate, formatYen } from '../../../src/ui/analytics/format';
import { CONVERSION_EVENT_TYPES, conversionEventLabel } from '../../../src/ui/analytics/labels';
import { LoadFailure, NavigationBusy } from '../../../src/ui/analytics/PageStates';
import { PromptTemplates } from '../../../src/ui/analytics/PromptTemplates';
import { withQuery } from '../../../src/ui/analytics/QueryForm';
import { useServerAction } from '../../../src/ui/analytics/useServerAction';
import type { Props } from './index.server';

type Point = Props['points'][number];

const PERIOD_OPTIONS = [
  { value: 'all', label: '全期間' },
  { value: '7d', label: '過去7日' },
  { value: '30d', label: '過去30日' },
  { value: '90d', label: '過去90日' },
];

const PROMPTS = [
  {
    title: 'CV計測ポイント設定',
    prompt:
      'LINE CAST のコンバージョン計測ポイントを設定したい。\n1. イベントタイプ（友だち追加、URLクリック、購入完了など）がそれぞれ何を数えるかを説明する\n2. 各 CV ポイントに付ける金額の目安を示す\n3. 友だち追加から購入までのファネル全体の計測の組み方を示す\n手順の形で答えてください。',
  },
  {
    title: 'コンバージョン分析',
    prompt:
      'LINE CAST のコンバージョンのデータを分析したい。\n1. CV ポイントごとの件数と金額をまとめる\n2. イベントタイプごとの CV 率と推移を見る\n3. CV 率を上げる改善案を挙げる\nレポートの形で答えてください。',
  },
];

function CreateForm({ onDone }: { onDone: () => void }) {
  const create = useServerAction();
  const [name, setName] = useState('');
  const [eventType, setEventType] = useState('');
  const [value, setValue] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const ok = await create.run('/admin/conversions?create', {
      name,
      eventType,
      value: value.trim() === '' ? null : value.trim(),
    });
    if (ok) onDone();
  };

  return (
    <Card title="CVポイントを作成">
      <form className="lc-an-form" onSubmit={submit} noValidate>
        {create.error && (
          <Notification type="error" title="作成できませんでした" headingLevel={3}>
            <p>{create.error}</p>
          </Notification>
        )}
        <div className="lc-an-form__grid">
          <TextField
            label="CV名"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            error={create.fieldErrors.name}
            autoComplete="off"
          />
          <Select
            label="イベントタイプ"
            required
            placeholder="選択してください"
            options={CONVERSION_EVENT_TYPES.map((t) => ({ value: t.value, label: `${t.label}（${t.value}）` }))}
            value={eventType}
            onChange={(e) => setEventType(e.target.value)}
            error={create.fieldErrors.eventType}
          />
          <TextField
            label="金額（円）"
            hint="任意。CV 1件あたりの売上として集計に足します。"
            inputMode="numeric"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            error={create.fieldErrors.value}
            width={12}
          />
        </div>
        <div className="lc-an-form__actions">
          <Button variant="secondary" onClick={onDone}>
            キャンセル
          </Button>
          <Button type="submit" loading={create.pending}>
            作成する
          </Button>
        </div>
      </form>
    </Card>
  );
}

export default function ConversionsPage({ points, report, period, accountName, loadFailed }: Props) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<Point | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const remove = useServerAction();

  const confirmDelete = async () => {
    if (!deleting) return;
    const ok = await remove.run('/admin/conversions?delete', { id: deleting.id });
    if (ok) setNotice(`「${deleting.name}」を削除しました。`);
    setDeleting(null);
  };

  const columns: DataTableColumn<Point>[] = [
    { key: 'name', header: 'CV名', rowHeader: true, cell: (p) => p.name },
    {
      key: 'eventType',
      header: 'イベントタイプ',
      cell: (p) => <StatusBadge tone="info" icon="dot">{conversionEventLabel(p.eventType)}</StatusBadge>,
    },
    { key: 'value', header: '金額', align: 'end', cell: (p) => (p.value == null ? '-' : formatYen(p.value)) },
    { key: 'createdAt', header: '作成日', cell: (p) => formatDate(p.createdAt) },
    {
      key: 'actions',
      header: '操作',
      cell: (p) => (
        <Button variant="tertiary" size="sm" icon="trash" onClick={() => setDeleting(p)} aria-label={`「${p.name}」を削除`}>
          削除
        </Button>
      ),
    },
  ];

  const totalCount = report.reduce((sum, r) => sum + r.totalCount, 0);
  const totalValue = report.reduce((sum, r) => sum + r.totalValue, 0);
  const periodLabel = PERIOD_OPTIONS.find((o) => o.value === period)?.label ?? '全期間';

  return (
    <div className="lc-an-page">
      <PageHeader
        title="コンバージョン計測"
        description="CVポイント定義 & レポート"
        meta={
          accountName
            ? `集計は選択中のアカウント「${accountName}」の友だちの CV です。CV ポイントの定義は全アカウント共通です。`
            : 'LINE アカウントがありません。CV ポイントの定義は全アカウント共通です。'
        }
        actions={
          <>
            <PromptTemplates prompts={PROMPTS} />
            <Button
              icon={creating ? undefined : 'plus'}
              variant={creating ? 'secondary' : 'primary'}
              onClick={() => setCreating((v) => !v)}
              aria-expanded={creating}
            >
              {creating ? 'キャンセル' : 'CVポイント作成'}
            </Button>
          </>
        }
      />

      {notice && (
        <Notification type="success" title={notice} onDismiss={() => setNotice(null)} />
      )}
      {remove.error && (
        <Notification type="error" title="削除できませんでした" onDismiss={remove.reset}>
          <p>{remove.error}</p>
        </Notification>
      )}

      {creating && (
        <CreateForm
          onDone={() => {
            setCreating(false);
          }}
        />
      )}

      <NavigationBusy />

      {loadFailed ? (
        <LoadFailure title="CVポイントを読み込めませんでした" />
      ) : (
        <>
          <section className="lc-an-section" aria-labelledby="cv-report-title">
            <div className="lc-an-toolbar">
              <h2 className="lc-an-section__title" id="cv-report-title">
                レポート
              </h2>
              <div className="lc-an-toolbar__end">
                <Select
                  label="期間"
                  size="sm"
                  options={PERIOD_OPTIONS}
                  value={period}
                  onChange={(e) =>
                    void router.visit(
                      withQuery(router.path, router.query, {
                        period: e.target.value === 'all' ? null : e.target.value,
                      }),
                      { preserveScroll: true },
                    )
                  }
                />
              </div>
            </div>
            {report.length === 0 ? (
              <EmptyState
                title="CVポイントがまだありません"
                description="作成するとイベント別の成果を計測できます。"
                headingLevel={3}
                action={
                  !creating && (
                    <Button icon="plus" onClick={() => setCreating(true)}>
                      CVポイント作成
                    </Button>
                  )
                }
              />
            ) : (
              <>
                <div className="lc-an-stats">
                  <StatCard label={`CV数（${periodLabel}）`} value={formatCount(totalCount)} unit="件" />
                  <StatCard label={`売上（${periodLabel}）`} value={formatYen(totalValue)} />
                </div>
                <ul className="lc-an-cv-cards" role="list">
                  {report.map((r) => (
                    <li key={r.conversionPointId} className="lc-an-cv-card">
                      <p className="lc-an-cv-card__name">{r.conversionPointName}</p>
                      <StatusBadge tone="info" icon="dot">
                        {conversionEventLabel(r.eventType)}
                      </StatusBadge>
                      <dl className="lc-an-cv-card__stats">
                        <div>
                          <dt>CV数</dt>
                          <dd className="lc-an-num">{formatCount(r.totalCount)}件</dd>
                        </div>
                        {r.totalValue > 0 && (
                          <div>
                            <dt>売上</dt>
                            <dd className="lc-an-num">{formatYen(r.totalValue)}</dd>
                          </div>
                        )}
                      </dl>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          {points.length > 0 && (
            <section className="lc-an-section" aria-labelledby="cv-points-title">
              <h2 className="lc-an-section__title" id="cv-points-title">
                CVポイント
              </h2>
              <DataTable
                caption={`CVポイントの一覧（${points.length}件）`}
                hideCaption
                columns={columns}
                rows={points}
                rowKey={(p) => p.id}
              />
            </section>
          )}
        </>
      )}

      <ConfirmDialog
        open={deleting !== null}
        title="CVポイントを削除しますか？"
        confirmLabel="削除する"
        danger
        pending={remove.pending}
        onConfirm={confirmDelete}
        onCancel={() => setDeleting(null)}
      >
        <p>「{deleting?.name}」を削除します。記録した CV も一緒に消えます。この操作は取り消せません。</p>
      </ConfirmDialog>
    </div>
  );
}
