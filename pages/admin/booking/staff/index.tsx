// /admin/booking/staff。予約を受けるスタッフ（指名なし枠を含む）の一覧、作成、編集、削除。受付時間はシフトの画面で決める。
import '../../../../src/styles/pages/booking.css';
import '../../../../src/styles/pages/booking-staff.css';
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
  StatusBadge,
  Textarea,
  TextField,
  type DataTableColumn,
} from '../../../../src/ui';
import { ActionForm, NoAccountState, PageNoticeBanner, renderFormError, usePageAction } from '../../../../src/ui/booking';
import { StaffPerson } from '../../../../src/ui/booking/StaffPerson';
import type { BookingStaffRow, Props } from './index.server';

type Editing = { mode: 'new' } | { mode: 'edit'; staff: BookingStaffRow } | null;

function shiftsHref(id: string): Href {
  return `/admin/booking/staff/shifts?staff_id=${encodeURIComponent(id)}` as Href;
}

function StaffDialog({ editing, onClose }: { editing: Exclude<Editing, null>; onClose: () => void }) {
  const row = editing.mode === 'edit' ? editing.staff : null;
  const form = useForm(
    '/admin/booking/staff?save',
    {
      id: row?.id ?? '',
      name: row?.name ?? '',
      display_name: row?.display_name ?? '',
      role: row?.role ?? '',
      profile_image_url: row?.profile_image_url ?? '',
      bio: row?.bio ?? '',
      sort_order: String(row?.sort_order ?? 0),
      is_designation_optional: row ? row.is_designation_optional === 1 : false,
      is_active: row ? row.is_active === 1 : true,
    } as never,
    { throwOnError: false, onSuccess: onClose },
  );
  const data = form.data as Record<string, string | boolean>;
  const errors = form.errors as Record<string, string | undefined>;
  const set = (key: string, value: string | boolean) => (form.setData as (k: string, v: unknown) => void)(key, value);
  const text = (key: string) => String(data[key] ?? '');
  const formId = 'booking-staff-form';

  return (
    <Dialog
      open
      onClose={onClose}
      title={row ? 'スタッフを編集' : '新規スタッフ'}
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
        <div className="lc-booking-fields">
          <TextField
            label="内部名"
            name="name"
            required
            hint="管理画面で使う名前"
            value={text('name')}
            onChange={(e) => set('name', e.target.value)}
            error={errors.name}
          />
          <TextField
            label="表示名"
            name="display_name"
            required
            hint="お客様の予約画面に出る名前"
            value={text('display_name')}
            onChange={(e) => set('display_name', e.target.value)}
            error={errors.display_name}
          />
        </div>
        <TextField
          label="役職"
          name="role"
          hint="例: トップスタイリスト"
          value={text('role')}
          onChange={(e) => set('role', e.target.value)}
          error={errors.role}
        />
        <TextField
          label="プロフィール画像の URL"
          name="profile_image_url"
          type="url"
          inputMode="url"
          hint="https:// で始まる画像の URL。空欄なら画像を出しません。"
          value={text('profile_image_url')}
          onChange={(e) => set('profile_image_url', e.target.value)}
          error={errors.profile_image_url}
        />
        <Textarea
          label="紹介文"
          name="bio"
          rows={3}
          value={text('bio')}
          onChange={(e) => set('bio', e.target.value)}
          error={errors.bio}
        />
        <TextField
          label="並び順"
          name="sort_order"
          type="number"
          inputMode="numeric"
          width={6}
          hint="小さい数から先に並びます"
          value={text('sort_order')}
          onChange={(e) => set('sort_order', e.target.value)}
          error={errors.sort_order}
        />
        <Checkbox
          label="「指名なし」の枠にする"
          name="is_designation_optional"
          hint="お客様が担当を選ばずに予約するときの受け皿です。"
          checked={data.is_designation_optional === true}
          onChange={(e) => set('is_designation_optional', e.target.checked)}
        />
        <Checkbox
          label="有効にする（予約を受ける）"
          name="is_active"
          checked={data.is_active === true}
          onChange={(e) => set('is_active', e.target.checked)}
        />
      </ActionForm>
    </Dialog>
  );
}

export default function BookingStaffPage({ account, staff, loadError }: Props) {
  const [editing, setEditing] = useState<Editing>(null);
  const [deleting, setDeleting] = useState<BookingStaffRow | null>(null);
  const page = usePageAction();

  const columns: DataTableColumn<BookingStaffRow>[] = [
    {
      key: 'name',
      header: 'スタッフ',
      rowHeader: true,
      cell: (s) => <StaffPerson displayName={s.display_name} name={s.name} imageUrl={s.profile_image_url} />,
    },
    { key: 'role', header: '役職', cell: (s) => s.role || '—' },
    { key: 'any', header: '指名なし枠', cell: (s) => (s.is_designation_optional === 1 ? 'はい' : 'いいえ') },
    {
      key: 'hours',
      header: '受付時間',
      cell: (s) =>
        s.has_working_hours === 1 ? (
          <StatusBadge tone="success">設定済み</StatusBadge>
        ) : (
          <Link href={shiftsHref(s.id)} aria-label={`${s.display_name}の受付時間は未設定。設定する`}>
            <StatusBadge tone="warning">未設定</StatusBadge>
          </Link>
        ),
    },
    { key: 'sort', header: '並び順', align: 'end', cell: (s) => String(s.sort_order) },
    {
      key: 'active',
      header: '状態',
      cell: (s) => (s.is_active === 1 ? <StatusBadge tone="success">有効</StatusBadge> : <StatusBadge>無効</StatusBadge>),
    },
    {
      key: 'actions',
      header: '操作',
      cell: (s) => (
        <div className="lc-cluster lc-cluster--sm lc-booking-actions">
          <Button variant="tertiary" size="sm" icon="edit" onClick={() => setEditing({ mode: 'edit', staff: s })} aria-label={`${s.display_name}を編集`}>
            編集
          </Button>
          <LinkButton variant="tertiary" size="sm" icon="clock" href={shiftsHref(s.id)} aria-label={`${s.display_name}のシフト`}>
            シフト
          </LinkButton>
          <Button variant="tertiary" size="sm" icon="trash" onClick={() => setDeleting(s)} aria-label={`${s.display_name}を削除`}>
            削除
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="lc-stack">
      <PageHeader
        title="予約のスタッフ"
        description="予約を受けるスタッフと「指名なし」の枠です。受付時間は「シフト」で決めます。管理画面にログインする担当者は「スタッフ管理」で扱います。"
        meta={account ? `対象のアカウント: ${account.name}` : undefined}
        actions={
          account ? (
            <Button icon="plus" onClick={() => setEditing({ mode: 'new' })}>
              新規スタッフ
            </Button>
          ) : undefined
        }
      />
      <PageNoticeBanner notice={page.notice} onDismiss={page.clearNotice} />
      {!account ? (
        <NoAccountState what="スタッフ" />
      ) : loadError ? (
        <ErrorState title="スタッフを読み込めませんでした" />
      ) : (
        <DataTable
          caption="予約のスタッフ"
          hideCaption
          columns={columns}
          rows={staff}
          rowKey={(s) => s.id}
          empty="まだスタッフがいません。「新規スタッフ」から作成してください。"
        />
      )}
      {editing && (
        <StaffDialog key={editing.mode === 'edit' ? editing.staff.id : 'new'} editing={editing} onClose={() => setEditing(null)} />
      )}
      <ConfirmDialog
        open={deleting !== null}
        title="スタッフを削除しますか？"
        confirmLabel="削除する"
        danger
        pending={page.pending === 'delete'}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          await page.run('delete', '/admin/booking/staff?delete', {
            data: { id: deleting.id },
            success: `「${deleting.display_name}」を削除しました`,
          });
          setDeleting(null);
        }}
      >
        <p>「{deleting?.display_name}」を削除します。既存の予約は残ります。</p>
      </ConfirmDialog>
    </div>
  );
}
