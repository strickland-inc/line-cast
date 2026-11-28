// /admin/booking/menus。予約メニューの一覧、作成、編集、削除と、メニュー直通 URL のコピー。
import '../../../../src/styles/pages/booking.css';
import { Link, useForm } from '@void/react';
import { useState } from 'react';
import type { Href } from 'void/routes';
import {
  Button,
  Checkbox,
  ConfirmDialog,
  DataTable,
  Dialog,
  ErrorState,
  LinkButton,
  PageHeader,
  Select,
  StatusBadge,
  Textarea,
  TextField,
  type DataTableColumn,
} from '../../../../src/ui';
import {
  ActionForm,
  CopyButton,
  NoAccountState,
  PageNoticeBanner,
  formatYen,
  renderFormError,
  usePageAction,
} from '../../../../src/ui/booking';
import type { MenuRow, Props } from './index.server';

type Editing = { mode: 'new' } | { mode: 'edit'; menu: MenuRow } | null;

function menuUrl(base: string, liffId: string, menuId: string): string {
  const url = new URL('/o', base);
  url.searchParams.set('liffId', liffId);
  url.searchParams.set('page', 'salon-book');
  url.searchParams.set('menu_id', menuId);
  return url.toString();
}

function MenuDialog({
  editing,
  tags,
  onClose,
}: {
  editing: Exclude<Editing, null>;
  tags: Props['tags'];
  onClose: () => void;
}) {
  const menu = editing.mode === 'edit' ? editing.menu : null;
  const form = useForm(
    '/admin/booking/menus?save',
    {
      id: menu?.id ?? '',
      name: menu?.name ?? '',
      category_label: menu?.category_label ?? '',
      description: menu?.description ?? '',
      duration_minutes: String(menu?.duration_minutes ?? 60),
      buffer_after_minutes: String(menu?.buffer_after_minutes ?? 0),
      base_price: String(menu?.base_price ?? 5000),
      sort_order: String(menu?.sort_order ?? 0),
      auto_tag_id: menu?.auto_tag_id ?? '',
      is_active: menu ? menu.is_active === 1 : true,
    } as never,
    { throwOnError: false, onSuccess: onClose },
  );
  const data = form.data as Record<string, string | boolean>;
  const errors = form.errors as Record<string, string | undefined>;
  const set = (key: string, value: string | boolean) => (form.setData as (k: string, v: unknown) => void)(key, value);
  const formId = 'menu-form';
  const text = (key: string) => String(data[key] ?? '');

  return (
    <Dialog
      open
      onClose={onClose}
      title={menu ? 'メニューを編集' : '新規メニュー'}
      size="lg"
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            キャンセル
          </Button>
          <Button type="submit" form={formId} loading={form.pending}>
            保存する
          </Button>
        </>
      }
    >
      <ActionForm form={form} id={formId} className="lc-stack lc-stack--sm" noValidate renderError={renderFormError()}>
        <input type="hidden" name="id" value={text('id')} />
        <TextField
          label="メニュー名"
          name="name"
          required
          value={text('name')}
          onChange={(e) => set('name', e.target.value)}
          error={errors.name}
        />
        <TextField
          label="カテゴリ"
          name="category_label"
          hint="例: カット、カラー。お客様の予約画面でメニューをまとめる見出しになります。"
          value={text('category_label')}
          onChange={(e) => set('category_label', e.target.value)}
          error={errors.category_label}
        />
        <Textarea
          label="説明"
          name="description"
          rows={3}
          value={text('description')}
          onChange={(e) => set('description', e.target.value)}
          error={errors.description}
        />
        <div className="lc-booking-fields">
          <TextField
            label="所要時間（分）"
            name="duration_minutes"
            type="number"
            inputMode="numeric"
            min={1}
            required
            width={6}
            value={text('duration_minutes')}
            onChange={(e) => set('duration_minutes', e.target.value)}
            error={errors.duration_minutes}
          />
          <TextField
            label="後バッファ（分）"
            name="buffer_after_minutes"
            type="number"
            inputMode="numeric"
            min={0}
            hint="施術のあと、次の予約を入れない時間"
            width={6}
            value={text('buffer_after_minutes')}
            onChange={(e) => set('buffer_after_minutes', e.target.value)}
            error={errors.buffer_after_minutes}
          />
          <TextField
            label="料金（円）"
            name="base_price"
            type="number"
            inputMode="numeric"
            min={0}
            required
            width={8}
            value={text('base_price')}
            onChange={(e) => set('base_price', e.target.value)}
            error={errors.base_price}
          />
          <TextField
            label="並び順"
            name="sort_order"
            type="number"
            inputMode="numeric"
            hint="小さい数から先に並びます"
            width={6}
            value={text('sort_order')}
            onChange={(e) => set('sort_order', e.target.value)}
            error={errors.sort_order}
          />
        </div>
        <Select
          label="予約の申込時に自動で付けるタグ"
          name="auto_tag_id"
          placeholder="付けない"
          options={tags.map((t) => ({ value: t.id, label: t.name }))}
          value={text('auto_tag_id')}
          onChange={(e) => set('auto_tag_id', e.target.value)}
          error={errors.auto_tag_id}
        />
        <Checkbox
          label="有効にする（お客様の予約画面に出す）"
          name="is_active"
          checked={data.is_active === true}
          onChange={(e) => set('is_active', e.target.checked)}
        />
      </ActionForm>
    </Dialog>
  );
}

export default function MenusPage({ account, menus, tags, base, loadError }: Props) {
  const [editing, setEditing] = useState<Editing>(null);
  const [deleting, setDeleting] = useState<MenuRow | null>(null);
  const page = usePageAction();
  const tagName = new Map(tags.map((t) => [t.id, t.name]));

  const columns: DataTableColumn<MenuRow>[] = [
    { key: 'name', header: '名前', rowHeader: true, cell: (m) => m.name },
    { key: 'category', header: 'カテゴリ', cell: (m) => m.category_label || '—' },
    {
      key: 'duration',
      header: '所要',
      align: 'end',
      cell: (m) => `${m.duration_minutes}分${m.buffer_after_minutes > 0 ? `（後 +${m.buffer_after_minutes}分）` : ''}`,
    },
    { key: 'price', header: '料金', align: 'end', cell: (m) => formatYen(m.base_price) || '0円' },
    { key: 'sort', header: '並び順', align: 'end', cell: (m) => String(m.sort_order) },
    {
      key: 'tag',
      header: '自動で付けるタグ',
      cell: (m) => (m.auto_tag_id ? (tagName.get(m.auto_tag_id) ?? '（削除されたタグ）') : '—'),
    },
    {
      key: 'active',
      header: '状態',
      cell: (m) => (m.is_active === 1 ? <StatusBadge tone="success">有効</StatusBadge> : <StatusBadge>無効</StatusBadge>),
    },
    {
      key: 'actions',
      header: '操作',
      cell: (m) => (
        <div className="lc-cluster lc-cluster--sm">
          <Button variant="tertiary" size="sm" icon="edit" onClick={() => setEditing({ mode: 'edit', menu: m })} aria-label={`${m.name}を編集`}>
            編集
          </Button>
          <LinkButton
            variant="tertiary"
            size="sm"
            href={`/admin/booking/menus/staff?menu_id=${encodeURIComponent(m.id)}` as Href}
            aria-label={`${m.name}のスタッフ割当`}
          >
            スタッフ割当
          </LinkButton>
          {account?.liffId && m.is_active === 1 ? (
            <CopyButton value={menuUrl(base, account.liffId, m.id)} aria-label={`${m.name}の専用URLをコピー`}>
              専用URLをコピー
            </CopyButton>
          ) : null}
          <Button
            variant="tertiary"
            size="sm"
            icon="trash"
            onClick={() => setDeleting(m)}
            aria-label={`${m.name}を削除`}
          >
            削除
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="lc-stack">
      <PageHeader
        title="メニュー"
        description="予約を受けるメニューの一覧です。所要時間と料金は、スタッフごとに上書きできます。"
        meta={account ? `対象のアカウント: ${account.name}` : undefined}
        actions={
          account ? (
            <Button icon="plus" onClick={() => setEditing({ mode: 'new' })}>
              新規メニュー
            </Button>
          ) : undefined
        }
      />
      <PageNoticeBanner notice={page.notice} onDismiss={page.clearNotice} />
      {!account ? (
        <NoAccountState what="メニュー" />
      ) : loadError ? (
        <ErrorState title="メニューを読み込めませんでした" />
      ) : (
        <>
          {!account.liffId && (
            <p className="lc-text-muted">
              メニューの専用 URL を出すには、<Link href="/admin/accounts">LINE アカウント</Link>で LIFF ID を設定してください。
            </p>
          )}
          <DataTable
            caption="予約メニュー"
            hideCaption
            columns={columns}
            rows={menus}
            rowKey={(m) => m.id}
            empty="まだメニューがありません。「新規メニュー」から作成してください。"
          />
          <p className="lc-text-muted">無効のメニューは、お客様の予約画面に出ないため、専用 URL をコピーできません。</p>
        </>
      )}
      {editing && <MenuDialog key={editing.mode === 'edit' ? editing.menu.id : 'new'} editing={editing} tags={tags} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={deleting !== null}
        title="メニューを削除しますか？"
        confirmLabel="削除する"
        danger
        pending={page.pending === 'delete'}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          const ok = await page.run('delete', '/admin/booking/menus?delete', {
            data: { id: deleting.id },
            success: `「${deleting.name}」を削除しました`,
          });
          void ok;
          setDeleting(null);
        }}
      >
        <p>「{deleting?.name}」を削除します。既存の予約は残ります。</p>
      </ConfirmDialog>
    </div>
  );
}
