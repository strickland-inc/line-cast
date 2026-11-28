// /admin/staff。管理画面にログインするスタッフの追加・編集・有効と無効・削除と、API キーの発行と再発行。owner だけ。
import '../../../src/styles/pages/settings.css';
import { useForm } from '@void/react';
import { useState } from 'react';
import {
  Button,
  ConfirmDialog,
  DataTable,
  Dialog,
  EmptyState,
  PageHeader,
  RadioGroup,
  StatusBadge,
  TextField,
  roleLabel,
  type DataTableColumn,
} from '../../../src/ui';
import { ActionForm, PageNoticeBanner, renderFormError } from '../../../src/ui/booking';
import { IssuedKeyNotice } from '../../../src/ui/settings/IssuedKeyNotice';
import { useSettingsAction } from '../../../src/ui/settings/useSettingsAction';
import type { Props } from './index.server';

type StaffRow = Props['staff'][number];
type Editing = { mode: 'new' } | { mode: 'edit'; staff: StaffRow } | null;

const ROLE_OPTIONS = [
  { value: 'staff', label: 'スタッフ', hint: '友だちの閲覧と個別の対応、予約とイベントの対応ができます。' },
  { value: 'admin', label: '管理者', hint: '配信、シナリオ、自動化などの作成と変更もできます。担当者とアカウントの管理はできません。' },
];

function StaffDialog({ editing, onClose }: { editing: Exclude<Editing, null>; onClose: () => void }) {
  const current = editing.mode === 'edit' ? editing.staff : null;
  const form = useForm(
    (current ? '/admin/staff?update' : '/admin/staff?create') as '/admin/staff?create',
    {
      ...(current ? { id: current.id } : {}),
      name: current?.name ?? '',
      email: current?.email ?? '',
      role: current?.role === 'admin' ? 'admin' : 'staff',
    } as never,
    { throwOnError: false, onSuccess: onClose },
  );
  const data = form.data as Record<string, string>;
  const errors = form.errors as Record<string, string | undefined>;
  const set = (key: string, value: string) => (form.setData as (k: string, v: unknown) => void)(key, value);
  const formId = 'staff-form';
  return (
    <Dialog
      open
      onClose={onClose}
      title={current ? 'スタッフを編集' : 'スタッフを追加'}
      description={current ? undefined : '追加すると、そのスタッフ用の API キーを1回だけ表示します。'}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            キャンセル
          </Button>
          <Button type="submit" form={formId} loading={form.pending}>
            {current ? '保存する' : '追加する'}
          </Button>
        </>
      }
    >
      <ActionForm form={form} id={formId} className="lc-stack lc-stack--sm" noValidate renderError={renderFormError(current ? '保存できませんでした' : '作成できませんでした')}>
        <TextField
          label="名前"
          name="name"
          required
          autoComplete="off"
          hint="例 田中 太郎"
          value={data.name ?? ''}
          onChange={(e) => set('name', e.target.value)}
          error={errors.name}
        />
        <TextField
          label="メールアドレス"
          name="email"
          type="email"
          autoComplete="off"
          hint="任意。連絡用に記録するだけで、ログインには使いません。"
          value={data.email ?? ''}
          onChange={(e) => set('email', e.target.value)}
          error={errors.email}
        />
        <RadioGroup
          label="ロール"
          name="role"
          required
          options={ROLE_OPTIONS}
          value={data.role}
          onChange={(v) => set('role', v)}
          error={errors.role}
        />
      </ActionForm>
    </Dialog>
  );
}

export default function StaffPage({ staff, meId }: Props) {
  const [editing, setEditing] = useState<Editing>(null);
  const [confirm, setConfirm] = useState<{ kind: 'delete' | 'regenerate'; staff: StaffRow } | null>(null);
  const page = useSettingsAction();

  const columns: DataTableColumn<StaffRow>[] = [
    { key: 'name', header: '名前', rowHeader: true, cell: (s) => s.name },
    { key: 'email', header: 'メール', cell: (s) => s.email || '—' },
    { key: 'role', header: 'ロール', cell: (s) => <span className="lc-settings-nowrap">{roleLabel[s.role]}</span> },
    { key: 'apiKey', header: 'API キー', cell: (s) => <span className="lc-settings-mono lc-settings-nowrap">{s.apiKey}</span> },
    {
      key: 'status',
      header: '状態',
      cell: (s) => (s.isActive ? <StatusBadge tone="success">有効</StatusBadge> : <StatusBadge>無効</StatusBadge>),
    },
    {
      key: 'actions',
      header: '操作',
      cell: (s) =>
        s.role === 'owner' ? (
          <span className="lc-text-muted">操作なし（オーナー）</span>
        ) : (
          <div className="lc-cluster lc-cluster--sm">
            <Button variant="tertiary" size="sm" icon="edit" onClick={() => setEditing({ mode: 'edit', staff: s })} aria-label={`${s.name}を編集`}>
              編集
            </Button>
            <Button
              variant="tertiary"
              size="sm"
              loading={page.pending === `active-${s.id}`}
              aria-label={`${s.name}を${s.isActive ? '無効' : '有効'}にする`}
              onClick={() =>
                page.run(`active-${s.id}`, '/admin/staff?setActive', {
                  data: { id: s.id, isActive: !s.isActive },
                  success: `${s.name} さんを${s.isActive ? '無効' : '有効'}にしました`,
                })
              }
            >
              {s.isActive ? '無効にする' : '有効にする'}
            </Button>
            <Button variant="tertiary" size="sm" icon="refresh" onClick={() => setConfirm({ kind: 'regenerate', staff: s })} aria-label={`${s.name}の API キーを再生成`}>
              キーを再生成
            </Button>
            {s.id !== meId && (
              <Button variant="tertiary" size="sm" icon="trash" onClick={() => setConfirm({ kind: 'delete', staff: s })} aria-label={`${s.name}を削除`}>
                削除
              </Button>
            )}
          </div>
        ),
    },
  ];

  const target = confirm?.staff;
  return (
    <div className="lc-stack">
      <PageHeader
        title="スタッフ管理"
        description="管理画面にログインするスタッフと、各自の API キーを管理します。全アカウント共通の設定です。"
        actions={
          <Button icon="plus" onClick={() => setEditing({ mode: 'new' })}>
            スタッフを追加
          </Button>
        }
      />
      <IssuedKeyNotice />
      <PageNoticeBanner notice={page.notice} onDismiss={page.clearNotice} />
      {staff.length === 0 ? (
        <EmptyState
          title="スタッフがいません"
          description="スタッフを追加すると、その人用の API キーでログインできるようになります。"
          action={
            <Button icon="plus" onClick={() => setEditing({ mode: 'new' })}>
              スタッフを追加
            </Button>
          }
        />
      ) : (
        <DataTable caption="スタッフ" hideCaption columns={columns} rows={staff} rowKey={(s) => s.id} />
      )}
      <p className="lc-text-muted">
        API キーは先頭と末尾の4字だけを表示します。キーを無くしたときは「キーを再生成」で作り直してください。無効にしたスタッフはログインできません。
      </p>
      {editing && <StaffDialog key={editing.mode === 'edit' ? editing.staff.id : 'new'} editing={editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={confirm !== null}
        title={confirm?.kind === 'delete' ? 'スタッフを削除しますか？' : 'API キーを再生成しますか？'}
        confirmLabel={confirm?.kind === 'delete' ? '削除する' : '再生成する'}
        danger
        pending={page.pending === 'confirm'}
        onCancel={() => setConfirm(null)}
        onConfirm={async () => {
          if (!confirm || !target) return;
          await page.run(
            'confirm',
            confirm.kind === 'delete' ? '/admin/staff?delete' : '/admin/staff?regenerate',
            {
              data: { id: target.id },
              success: confirm.kind === 'delete' ? `${target.name} さんを削除しました` : undefined,
            },
          );
          setConfirm(null);
        }}
      >
        <p>
          {confirm?.kind === 'delete'
            ? `${target?.name} さんを削除します。この操作は取り消せません。`
            : `${target?.name} さんの現在の API キーは無効になり、そのキーでのログインは切れます。`}
        </p>
      </ConfirmDialog>
    </div>
  );
}
