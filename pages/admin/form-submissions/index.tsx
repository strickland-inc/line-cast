// /admin/form-submissions。フォームごとの回答の件数・回答元アカウント・回答内容。
import '../../../src/styles/pages/analytics.css';
import { Link, useRouter } from '@void/react';
import { useState, type FormEvent } from 'react';
import type { Href } from 'void/routes';
import {
  Button,
  Card,
  DataTable,
  Dialog,
  EmptyState,
  LinkButton,
  Notification,
  PageHeader,
  Pagination,
  StatusBadge,
  TextField,
  type DataTableColumn,
} from '../../../src/ui';
import { formatAnswer } from '../../../src/ui/analytics/form-list';
import { formatCount, formatDate, formatDateTime, formatElapsed, machineDateTime, toEpochMs } from '../../../src/ui/analytics/format';
import { LoadFailure, NavigationBusy } from '../../../src/ui/analytics/PageStates';
import { FilterLinks, QueryForm, withQuery } from '../../../src/ui/analytics/QueryForm';
import { useServerAction } from '../../../src/ui/analytics/useServerAction';
import type { Props } from './index.server';

type FormView = Props['forms'][number];
type Selected = NonNullable<Props['selected']>;
type Submission = Selected['submissions'][number];

function chatHref(friendId: string): Href {
  return `/admin/chats?friend=${encodeURIComponent(friendId)}` as Href;
}

function RenameDialog({ form, onClose, onDone }: { form: FormView | null; onClose: () => void; onDone: (name: string) => void }) {
  const rename = useServerAction();
  const [name, setName] = useState('');
  const [lastId, setLastId] = useState<string | null>(null);
  if (form && form.id !== lastId) {
    setLastId(form.id);
    setName(form.name);
    rename.reset();
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!form) return;
    if (await rename.run('/admin/form-submissions?rename', { id: form.id, name })) onDone(name);
  };
  return (
    <Dialog
      open={form !== null}
      onClose={onClose}
      title="フォーム名を変更"
      description="回答データやURLは変わりませんが、回答者に表示されるフォーム名も変わります。"
    >
      <form id="form-rename" className="lc-an-form" onSubmit={submit} noValidate>
        {rename.error && !rename.fieldErrors.name && (
          <Notification type="error" title="フォーム名を変更できませんでした" headingLevel={3}>
            <p>{rename.error}</p>
          </Notification>
        )}
        <TextField
          label="フォーム名"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          hint="推奨：サービス名｜目的（対象・導線）"
          error={rename.fieldErrors.name}
          autoComplete="off"
        />
        <div className="lc-an-form__actions">
          <Button variant="secondary" onClick={onClose}>
            キャンセル
          </Button>
          <Button type="submit" loading={rename.pending}>
            変更する
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function FormCard({ form, selected, nowMs, onRename }: { form: FormView; selected: boolean; nowMs: number; onRename: () => void }) {
  const router = useRouter();
  const href = withQuery(router.path, router.query, { form: form.id, page: null, submission: null });
  return (
    <li className={selected ? 'lc-an-form-card lc-an-form-card--selected' : 'lc-an-form-card'}>
      <div className="lc-an-form-card__head">
        <h3 className="lc-an-form-card__name">
          <Link href={href} aria-current={selected ? 'true' : undefined} preserveScroll>
            {form.name}
          </Link>
        </h3>
        <Button variant="tertiary" size="sm" icon="edit" onClick={onRename} aria-label={`「${form.name}」の名前を変更`}>
          名前を変更
        </Button>
      </div>
      <p className="lc-an-form-card__count">
        <span className="lc-an-num">{formatCount(form.submitCount)}</span>
        <span className="lc-text-muted">件の回答</span>
      </p>
      {form.usedByAccounts.length > 0 ? (
        <ul className="lc-an-chips" role="list" aria-label="回答元のアカウント">
          {form.usedByAccounts.map((a) => (
            <li key={a.id} className="lc-an-chip">
              {a.name} <span className="lc-an-num">{formatCount(a.count)}件</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="lc-text-muted">回答元アカウントなし</p>
      )}
      <div className="lc-an-form-card__foot">
        <span>
          {form.lastSubmittedAt ? (
            <>
              最終回答{' '}
              <time dateTime={machineDateTime(form.lastSubmittedAt)}>{formatElapsed(toEpochMs(form.lastSubmittedAt), nowMs)}</time>
            </>
          ) : (
            '回答はまだありません'
          )}
        </span>
        {!form.isActive && <StatusBadge tone="neutral" icon="pause">停止中</StatusBadge>}
        {form.duplicateName && (
          <span>
            同名あり・{form.fieldCount}項目・作成 {formatDate(form.createdAt).slice(5)}
          </span>
        )}
      </div>
    </li>
  );
}

function SubmissionDetail({ selected, detail }: { selected: Selected; detail: Submission }) {
  const router = useRouter();
  return (
    <Card
      title="回答の詳細"
      headingLevel={3}
      actions={
        <LinkButton
          variant="tertiary"
          size="sm"
          icon="close"
          href={withQuery(router.path, router.query, { submission: null })}
        >
          詳細を閉じる
        </LinkButton>
      }
    >
      <dl className="lc-an-answer">
        <div>
          <dt>回答者</dt>
          <dd>
            {detail.friendName || '不明'}
            {detail.friendId && (
              <>
                {' '}
                <Link href={chatHref(detail.friendId)}>→ チャットを開く</Link>
              </>
            )}
          </dd>
        </div>
        <div>
          <dt>送信日時</dt>
          <dd>
            <time dateTime={machineDateTime(detail.createdAt)}>{formatDateTime(detail.createdAt)}</time>
          </dd>
        </div>
        {selected.detailFields.map((f) => (
          <div key={f.name}>
            <dt>{f.label}</dt>
            <dd className="lc-an-answer__value">{formatAnswer(detail.data[f.name])}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function SubmissionsSection({
  selected,
  scope,
  accountName,
  failed,
  pageSize,
}: {
  selected: Selected | null;
  scope: string;
  accountName: string | null;
  failed: boolean;
  pageSize: number;
}) {
  const router = useRouter();
  if (failed || !selected) {
    return <LoadFailure title="回答を読み込めませんでした" />;
  }
  const columns: DataTableColumn<Submission>[] = [
    {
      key: 'name',
      header: '名前',
      rowHeader: true,
      cell: (s) => (s.friendId ? <Link href={chatHref(s.friendId)}>{s.friendName || '不明'}</Link> : s.friendName || '不明'),
    },
    {
      key: 'createdAt',
      header: '日時',
      cell: (s) => (
        <time className="lc-an-nowrap" dateTime={machineDateTime(s.createdAt)}>
          {formatDateTime(s.createdAt)}
        </time>
      ),
    },
    ...selected.columns.map((col) => ({
      key: `f-${col.name}`,
      header: col.label,
      cell: (s: Submission) => <span className="lc-an-clamp">{formatAnswer(s.data[col.name])}</span>,
    })),
    ...(selected.extraCount > 0
      ? [{ key: 'more', header: 'ほかの項目', cell: () => <span className="lc-an-nowrap">他 {selected.extraCount} 項目</span> }]
      : []),
    {
      key: 'detail',
      header: '詳細',
      cell: (s) => (
        <Link
          href={withQuery(router.path, router.query, { submission: s.id })}
          aria-current={selected.detail?.id === s.id ? 'true' : undefined}
          preserveScroll
        >
          詳細<span className="lc-visually-hidden">（{s.friendName || '不明'}・{formatDateTime(s.createdAt)}）</span>
        </Link>
      ),
    },
  ];
  const from = (selected.page - 1) * pageSize + 1;
  const to = from + selected.submissions.length - 1;
  return (
    <>
      {selected.total === 0 ? (
        <EmptyState
          title="回答がありません"
          description={
            scope === 'all' ? '回答が送信されるとここに表示されます。' : `選択中のアカウント「${accountName ?? ''}」の友だちからの回答はまだありません。`
          }
          headingLevel={3}
        />
      ) : (
        <>
          <DataTable
            caption={`「${selected.name}」の回答（${formatCount(selected.total)}件）`}
            hideCaption
            columns={columns}
            rows={selected.submissions}
            rowKey={(s) => s.id}
            rowClassName={(s) => (selected.detail?.id === s.id ? 'lc-an-row--selected' : undefined)}
            dense
          />
          <Pagination
            page={selected.page}
            totalPages={selected.totalPages}
            label="回答のページ送り"
            summary={`${formatCount(from)}〜${formatCount(to)} 件 / 全${formatCount(selected.total)}件`}
            hrefFor={(p) => withQuery(router.path, router.query, { page: p === 1 ? null : String(p), submission: null })}
          />
        </>
      )}
      {selected.detail && <SubmissionDetail selected={selected} detail={selected.detail} />}
    </>
  );
}

export default function FormSubmissionsPage(props: Props) {
  const { forms, counts, loadFailed, filter, q, scope, selected, selectedMissing, submissionsFailed, nowMs, accountName } = props;
  const router = useRouter();
  const [renaming, setRenaming] = useState<FormView | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const formParam = router.query.get('form');
  const scopeText = accountName
    ? `回答の表は、選択中のアカウント「${accountName}」の友だちの回答を出します。フォームの定義と件数は全アカウント共通です。`
    : 'フォームの定義と件数は全アカウント共通です。';

  return (
    <div className="lc-an-page">
      <PageHeader
        title="フォーム回答"
        description="送信されたフォームを件数・配信アカウント・回答内容まで一覧で確認"
        meta={scopeText}
      />

      {notice && <Notification type="success" title={notice} onDismiss={() => setNotice(null)} />}

      <NavigationBusy />

      {loadFailed ? (
        <LoadFailure title="フォームを読み込めませんでした" />
      ) : counts.all === 0 ? (
        <EmptyState title="フォームがまだありません" description="フォームが作成されると回答を確認できます。" />
      ) : (
        <section className="lc-an-section" aria-labelledby="forms-title">
          <h2 className="lc-an-section__title" id="forms-title">
            フォーム
          </h2>
          <div className="lc-an-toolbar">
            <FilterLinks
              label="回答の有無で絞り込み"
              param="filter"
              current={filter}
              defaultValue="all"
              items={[
                { value: 'all', label: 'すべて', count: counts.all },
                { value: 'answered', label: '回答あり', count: counts.answered },
                { value: 'unanswered', label: '未回答', count: counts.unanswered },
              ]}
            />
            <QueryForm label="フォームの検索" className="lc-an-toolbar__end">
              <TextField label="フォーム名・アカウントで検索" name="q" type="search" defaultValue={q} size="sm" />
              <Button type="submit" variant="secondary" size="sm" icon="search">
                検索
              </Button>
            </QueryForm>
          </div>
          <p className="lc-text-muted" role="status">
            最新回答順。{q ? `${formatCount(forms.length)}件見つかりました。` : ''}
          </p>
          {forms.length === 0 ? (
            <EmptyState title="条件に合うフォームがありません" description="検索条件を変更してください。" headingLevel={3} />
          ) : (
            <ul className="lc-an-form-cards" role="list">
              {forms.map((f) => (
                <FormCard key={f.id} form={f} selected={formParam === f.id} nowMs={nowMs} onRename={() => setRenaming(f)} />
              ))}
            </ul>
          )}
        </section>
      )}

      {selectedMissing && (
        <Notification type="warning" title="フォームが見つかりません">
          <p>削除されたか、URL が違います。一覧から選び直してください。</p>
        </Notification>
      )}

      {formParam && !selectedMissing && !loadFailed && (
        <section className="lc-an-section" aria-labelledby="submissions-title">
          <div className="lc-an-toolbar">
            <div>
              <h2 className="lc-an-section__title" id="submissions-title">
                {selected ? `「${selected.name}」の回答` : '回答'}
              </h2>
              {selected && (
                <p className="lc-text-muted">
                  {formatCount(selected.total)}件（{scope === 'all' ? '全アカウント' : `選択中のアカウント「${accountName ?? ''}」`}）
                </p>
              )}
            </div>
            <div className="lc-an-toolbar__end lc-an-row-actions">
              <LinkButton
                variant="tertiary"
                size="sm"
                href={withQuery(router.path, router.query, { scope: scope === 'all' ? null : 'all', page: null, submission: null })}
              >
                {scope === 'all' ? '選択中のアカウントの回答だけ見る' : '全アカウントの回答を見る'}
              </LinkButton>
              <LinkButton
                variant="secondary"
                size="sm"
                icon="close"
                href={withQuery(router.path, router.query, { form: null, page: null, submission: null, scope: null })}
              >
                閉じる
              </LinkButton>
            </div>
          </div>
          <SubmissionsSection selected={selected} scope={scope} accountName={accountName} failed={submissionsFailed} pageSize={props.pageSize} />
        </section>
      )}

      <RenameDialog
        form={renaming}
        onClose={() => setRenaming(null)}
        onDone={(name) => {
          setRenaming(null);
          setNotice(`フォーム名を「${name.replace(/\s+/g, ' ').trim()}」に変更しました。`);
        }}
      />
    </div>
  );
}
