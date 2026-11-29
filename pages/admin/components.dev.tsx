// /admin/components（開発サーバーだけ）。src/ui の部品と状態を1画面に並べた見本。見た目の確認に使う。
// 管理画面の枠も、見本のデータ（下の demoShell）で一緒に描く。
import { useState } from 'react';
import type { Href } from 'void/routes';
import {
  AdminShell,
  Button,
  Card,
  ChatBubble,
  Checkbox,
  ConfirmDialog,
  DataTable,
  Dialog,
  EmptyState,
  ErrorState,
  Fieldset,
  LinkButton,
  LoadingState,
  Notification,
  PageHeader,
  Pagination,
  RadioGroup,
  Select,
  StatCard,
  StatusBadge,
  Switch,
  Tabs,
  Textarea,
  TextField,
  type AdminShellData,
  type DataTableColumn,
  type SortState,
} from '../../src/ui';

export const layout = 'bare';

const demoShell: AdminShellData = {
  staff: { name: '山田 花子', role: 'owner' },
  accounts: [
    { id: 'acc-1', name: 'main', displayName: 'デモ公式アカウント', basicId: '@123abcde', isActive: true },
    { id: 'acc-2', name: 'sub', displayName: 'LINE CAST サポート', basicId: '@987zyxwv', isActive: true },
    { id: 'acc-3', name: 'old', displayName: '旧アカウント', basicId: '@000aaaaa', isActive: false },
  ],
  selectedAccountId: 'acc-1',
  unansweredCount: 12,
  quota: {
    level: 'warning',
    title: '上限が近づいています',
    message: '友だち 4,620 / 5,000・今月の配信 182,000 / 200,000',
  },
};

interface Broadcast {
  id: string;
  title: string;
  status: 'draft' | 'scheduled' | 'sending' | 'sent' | 'check';
  target: string;
  count: number;
  scheduledAt: string;
}

const broadcasts: Broadcast[] = [
  {
    id: 'b1',
    title: '11月のセミナーのご案内',
    status: 'sent',
    target: '全員',
    count: 4620,
    scheduledAt: '2026/11/20 10:00',
  },
  {
    id: 'b2',
    title: '年末年始の営業時間',
    status: 'scheduled',
    target: 'タグ: 既存顧客',
    count: 1280,
    scheduledAt: '2026/12/20 09:00',
  },
  { id: 'b3', title: '新サービスの先行案内', status: 'draft', target: '全員', count: 0, scheduledAt: '—' },
  {
    id: 'b4',
    title: 'アンケートのお願い',
    status: 'sending',
    target: '重複除外（2アカウント）',
    count: 3100,
    scheduledAt: '2026/11/26 12:00',
  },
  {
    id: 'b5',
    title: 'キャンペーン終了のお知らせ',
    status: 'check',
    target: '全員',
    count: 4588,
    scheduledAt: '2026/11/18 18:00',
  },
];

const statusBadge: Record<
  Broadcast['status'],
  { tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger'; label: string }
> = {
  draft: { tone: 'neutral', label: '下書き' },
  scheduled: { tone: 'info', label: '予約済み' },
  sending: { tone: 'warning', label: '送信中' },
  sent: { tone: 'success', label: '送信完了' },
  check: { tone: 'danger', label: '要確認' },
};

const columns: DataTableColumn<Broadcast>[] = [
  { key: 'title', header: '配信タイトル', sortable: true, rowHeader: true },
  {
    key: 'status',
    header: '状態',
    cell: (b) => <StatusBadge tone={statusBadge[b.status].tone}>{statusBadge[b.status].label}</StatusBadge>,
  },
  { key: 'target', header: '配信対象' },
  {
    key: 'count',
    header: '配信数',
    sortable: true,
    align: 'end',
    cell: (b) => `${b.count.toLocaleString('ja-JP')} 人`,
  },
  { key: 'scheduledAt', header: '予約日時', sortable: true },
];

const colorTokens = [
  ['--lc-color-text', '本文'],
  ['--lc-color-text-muted', '補足の文字'],
  ['--lc-color-key', 'キーカラー'],
  ['--lc-color-link', 'リンク'],
  ['--lc-color-success', '成功'],
  ['--lc-color-error', 'エラー'],
  ['--lc-color-warning', '注意'],
  ['--lc-color-border-field', '入力欄の枠'],
  ['--lc-color-border', '区切り線'],
  ['--lc-color-bg-subtle', '背景（薄い）'],
  ['--lc-color-bg-selected', '選択中の面'],
  ['--lc-color-focus-ring', 'フォーカス'],
] as const;

function sortRows(rows: Broadcast[], sort: SortState): Broadcast[] {
  const dir = sort.direction === 'ascending' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = a[sort.key as keyof Broadcast];
    const y = b[sort.key as keyof Broadcast];
    return (x > y ? 1 : x < y ? -1 : 0) * dir;
  });
}

export default function ComponentsShowcase() {
  const [shell, setShell] = useState(demoShell);
  const [sort, setSort] = useState<SortState>({ key: 'scheduledAt', direction: 'descending' });
  const [dialogOpen, setDialogOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [deleted, setDeleted] = useState(false);

  const fakeDelete = () => {
    setDeleting(true);
    setTimeout(() => {
      setDeleting(false);
      setConfirmOpen(false);
      setDeleted(true);
    }, 800);
  };

  return (
    <AdminShell
      data={shell}
      currentPath="/admin/components"
      onSelectAccount={(id) => setShell((s) => ({ ...s, selectedAccountId: id }))}
    >
      <PageHeader
        title="部品の見本"
        description="src/ui の共通部品と、その状態の一覧。開発サーバーだけで開ける。"
        breadcrumbs={[{ label: '友だち管理', href: '/admin/friends' as Href }, { label: '部品の見本' }]}
        actions={
          <>
            <Button variant="secondary" icon="refresh">
              再読み込み
            </Button>
            <Button icon="plus">新規配信</Button>
          </>
        }
      />

      <section className="lc-showcase__section" aria-labelledby="sc-colors">
        <h2 id="sc-colors">色のトークン</h2>
        <ul className="lc-showcase__swatches" role="list">
          {colorTokens.map(([token, name]) => (
            <li key={token} className="lc-showcase__swatch">
              <span className="lc-showcase__chip" style={{ backgroundColor: `var(${token})` }} aria-hidden="true" />
              <strong>{name}</strong>
              <code>{token}</code>
            </li>
          ))}
        </ul>
      </section>

      <section className="lc-showcase__section" aria-labelledby="sc-buttons">
        <h2 id="sc-buttons">ボタン</h2>
        <h3>種類</h3>
        <div className="lc-cluster">
          <Button>主ボタン</Button>
          <Button variant="secondary">副ボタン</Button>
          <Button variant="tertiary">テキストボタン</Button>
          <Button variant="danger" icon="trash">
            削除する
          </Button>
        </div>
        <h3>大きさ</h3>
        <div className="lc-cluster">
          <Button size="lg">大</Button>
          <Button size="md">中</Button>
          <Button size="sm">小</Button>
          <Button size="sm" variant="secondary" icon="edit">
            編集
          </Button>
        </div>
        <h3>状態</h3>
        <div className="lc-cluster">
          <Button
            loading={saving}
            onClick={() => {
              setSaving(true);
              setTimeout(() => setSaving(false), 1500);
            }}
          >
            保存する
          </Button>
          <Button loading>送信中のボタン</Button>
          <Button disabled>押せないボタン</Button>
          <Button variant="secondary" disabled>
            押せない副ボタン
          </Button>
          <LinkButton href={'/admin/broadcasts' as Href} iconEnd="chevron-right">
            配信の一覧へ
          </LinkButton>
        </div>
      </section>

      <section className="lc-showcase__section" aria-labelledby="sc-forms">
        <h2 id="sc-forms">フォーム</h2>
        <form className="lc-stack" onSubmit={(e) => e.preventDefault()} noValidate>
          <TextField label="配信タイトル" name="title" required hint="友だちには表示されません。管理用の名前です。" />
          <TextField
            label="予約日時"
            name="scheduledAt"
            type="datetime-local"
            required
            width={22}
            error="予約日時を入力してください。"
          />
          <TextField label="LINE ユーザー ID" name="lineUserId" defaultValue="U1234567890abcdef" readOnly />
          <TextField label="使えない入力欄" name="disabled" disabled defaultValue="変更できません" />
          <Textarea
            label="本文"
            name="body"
            required
            hint="500 文字まで。"
            placeholder="例：本日のセミナーは 19 時からです。"
          />
          <Select
            label="並び順"
            name="sort"
            options={[
              { value: 'recent', label: '友だち追加の新しい順' },
              { value: 'oldest', label: '友だち追加の古い順' },
            ]}
          />
          <Select
            label="タグ"
            name="tag"
            placeholder="選択してください"
            options={[
              { value: 't1', label: '既存顧客' },
              { value: 't2', label: 'セミナー参加' },
            ]}
            error="タグを選んでください。"
            required
          />
          <RadioGroup
            label="配信対象"
            name="target"
            required
            defaultValue="all"
            options={[
              { value: 'all', label: '全員' },
              { value: 'tag', label: 'タグで絞り込み' },
              {
                value: 'dedup',
                label: '複数アカウント重複除外',
                hint: '同じ人に2回届かないよう、1アカウントからだけ送ります。',
              },
            ]}
          />
          <Fieldset label="通知" hint="当てはまるものをすべて選んでください。">
            <Checkbox label="リンクを短縮する（クリック計測）" name="trackLinks" defaultChecked />
            <Checkbox label="テスト送信してから本送信する" name="testFirst" />
            <Checkbox label="利用規約に同意する" name="agree" error="同意が必要です。" />
          </Fieldset>
          <Switch label="シナリオを有効にする" checked={active} onChange={setActive} />
          <div className="lc-cluster">
            <Button type="submit">保存する</Button>
            <Button variant="secondary" type="reset">
              元に戻す
            </Button>
          </div>
        </form>
      </section>

      <section className="lc-showcase__section" aria-labelledby="sc-notices">
        <h2 id="sc-notices">通知</h2>
        <Notification type="info" title="配信は 5 分ごとに処理されます" announce="none" headingLevel={3}>
          <p>予約した時刻から最大 5 分遅れて届きます。</p>
        </Notification>
        {deleted ? (
          <Notification
            type="success"
            title="配信を削除しました"
            headingLevel={3}
            onDismiss={() => setDeleted(false)}
          />
        ) : (
          <Notification type="success" title="配信を予約しました" announce="none" headingLevel={3}>
            <p>12 月 20 日 9:00 に 1,280 人へ送ります。</p>
          </Notification>
        )}
        <Notification
          type="warning"
          title="上限が近づいています"
          announce="none"
          headingLevel={3}
          actions={
            <Button variant="secondary" size="sm">
              詳しく見る
            </Button>
          }
        >
          <p>今月の配信は 182,000 / 200,000 通です。</p>
        </Notification>
        {!dismissed && (
          <Notification
            type="error"
            title="友だちを読み込めませんでした"
            announce="none"
            headingLevel={3}
            onDismiss={() => setDismissed(true)}
          >
            <p>通信を確かめて、もう一度お試しください。</p>
          </Notification>
        )}
      </section>

      <section className="lc-showcase__section" aria-labelledby="sc-badges">
        <h2 id="sc-badges">状態バッジ</h2>
        <div className="lc-cluster lc-cluster--sm">
          <StatusBadge>下書き</StatusBadge>
          <StatusBadge tone="info">予約済み</StatusBadge>
          <StatusBadge tone="warning">送信中</StatusBadge>
          <StatusBadge tone="success">送信完了</StatusBadge>
          <StatusBadge tone="danger">要確認</StatusBadge>
          <StatusBadge tone="danger" icon="dot">
            未対応
          </StatusBadge>
          <StatusBadge tone="warning" icon="clock">
            対応中
          </StatusBadge>
          <StatusBadge tone="success">解決済</StatusBadge>
          <StatusBadge tone="neutral" icon="blocked">
            ブロック
          </StatusBadge>
        </div>
      </section>

      <section className="lc-showcase__section" aria-labelledby="sc-table">
        <h2 id="sc-table">表とページ送り</h2>
        <DataTable
          caption="一斉配信の一覧"
          columns={columns}
          rows={sortRows(broadcasts, sort)}
          rowKey={(b) => b.id}
          sort={sort}
          onSortChange={setSort}
        />
        <Pagination
          page={3}
          totalPages={12}
          hrefFor={(p) => `/admin/components?page=${p}` as Href}
          summary="41〜60 件 / 全 234 件"
        />
        <DataTable
          caption="検索結果（0 件のとき）"
          columns={columns}
          rows={[]}
          rowKey={(b) => b.id}
          dense
          empty="条件に合う配信はありません。絞り込みを変えてお試しください。"
        />
      </section>

      <section className="lc-showcase__section" aria-labelledby="sc-tabs">
        <h2 id="sc-tabs">タブ</h2>
        <Tabs
          label="アフィリエイト"
          tabs={[
            {
              id: 'affiliates',
              label: 'アフィリエイター',
              badge: 8,
              panel: <p>アフィリエイターの一覧がここに入ります。</p>,
            },
            { id: 'offers', label: 'ASP 案件', badge: 3, panel: <p>ASP 案件の一覧がここに入ります。</p> },
            { id: 'approvals', label: '成果承認', badge: 0, panel: <p>承認待ちの成果はありません。</p> },
          ]}
        />
      </section>

      <section className="lc-showcase__section" aria-labelledby="sc-dialogs">
        <h2 id="sc-dialogs">ダイアログ</h2>
        <div className="lc-cluster">
          <Button variant="secondary" icon="plus" onClick={() => setDialogOpen(true)}>
            タグを作成
          </Button>
          <Button variant="danger" icon="trash" onClick={() => setConfirmOpen(true)}>
            配信を削除
          </Button>
        </div>
        <Dialog
          open={dialogOpen}
          onClose={() => setDialogOpen(false)}
          title="タグを作成"
          description="友だちの分類や自動化に使う名前を付けます。"
          actions={
            <>
              <Button variant="secondary" onClick={() => setDialogOpen(false)}>
                キャンセル
              </Button>
              <Button onClick={() => setDialogOpen(false)}>作成する</Button>
            </>
          }
        >
          <TextField label="タグ名" name="tagName" required />
          <Select
            label="色"
            name="color"
            options={[
              { value: 'green', label: '緑' },
              { value: 'blue', label: '青' },
            ]}
          />
        </Dialog>
        <ConfirmDialog
          open={confirmOpen}
          title="配信を削除しますか？"
          confirmLabel="削除する"
          danger
          pending={deleting}
          onConfirm={fakeDelete}
          onCancel={() => setConfirmOpen(false)}
        >
          <p>「年末年始の営業時間」を削除します。この操作は取り消せません。</p>
        </ConfirmDialog>
      </section>

      <section className="lc-showcase__section" aria-labelledby="sc-states">
        <h2 id="sc-states">空・読み込み中・失敗</h2>
        <div className="lc-grid">
          <EmptyState
            headingLevel={3}
            title="配信がありません"
            description="最初の配信を作ると、ここに一覧が出ます。"
            action={<Button icon="plus">新規配信</Button>}
          />
          <LoadingState label="友だちを読み込み中" />
          <ErrorState
            headingLevel={3}
            title="友だちを読み込めませんでした"
            action={
              <Button variant="secondary" icon="refresh">
                再読み込み
              </Button>
            }
          />
        </div>
        <Card title="未対応" headingLevel={3}>
          <LoadingState label="未対応の会話を読み込み中" skeletonLines={3} />
        </Card>
      </section>

      <section className="lc-showcase__section" aria-labelledby="sc-stats">
        <h2 id="sc-stats">数値カード</h2>
        <div className="lc-grid">
          <StatCard
            label="友だち"
            value="4,620"
            unit="人"
            note="今日 +18・今週 +96"
            link={{ href: '/admin/friends' as Href, label: '一覧へ' }}
          />
          <StatCard label="ブロック（前日比）" value="3" unit="人" note="前日より 1 人多い" />
          <StatCard label="配信クォータ 残り" value="18,000" unit="通" note="上限 200,000 通" alert />
        </div>
      </section>

      <section className="lc-showcase__section" aria-labelledby="sc-chat">
        <h2 id="sc-chat">チャットの吹き出し</h2>
        <div className="lc-showcase__chat">
          <ChatBubble direction="in" sender="山田 花子" dateTime="2026-11-26T14:02:00+09:00" timeLabel="14:02">
            セミナーの資料はどこで見られますか？
          </ChatBubble>
          <ChatBubble
            direction="out"
            sender="スタッフ"
            dateTime="2026-11-26T14:05:00+09:00"
            timeLabel="14:05"
            status="既読"
          >
            こちらのリンクからご覧いただけます。{'\n'}ご不明な点があればお知らせください。
          </ChatBubble>
        </div>
      </section>
    </AdminShell>
  );
}
