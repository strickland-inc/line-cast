// /admin/tags（タグ管理）。一覧、作成、マイルの設定、削除。データと action は index.server.ts。
import '../../../src/styles/pages/crm.css';
import { useState } from 'react';
import {
  Button,
  ConfirmDialog,
  DataTable,
  Dialog,
  EmptyState,
  ErrorState,
  Fieldset,
  Notification,
  PageHeader,
  TextField,
  type DataTableColumn,
} from '../../../src/ui';
import { formatCount, formatDate } from '../../../src/ui/crm/format';
import { TagChip } from '../../../src/ui/crm/TagChip';
import { useCrmAction } from '../../../src/ui/crm/useCrmAction';
import type { Props } from './index.server';

type TagRow = Props['tags'][number];

const PRESET_COLORS = [
  { value: '#0B8A40', label: '緑' },
  { value: '#10B981', label: '青緑' },
  { value: '#F59E0B', label: '黄' },
  { value: '#EF4444', label: '赤' },
  { value: '#767A83', label: '灰' },
  { value: '#EC4899', label: '桃' },
  { value: '#06B6D4', label: '水色' },
  { value: '#6B7280', label: '濃い灰' },
];

function multiplierText(bps: number | null): string {
  return bps === null ? 'なし' : `${(bps / 10_000).toLocaleString('ja-JP', { maximumFractionDigits: 4 })} 倍`;
}

function CreateTagForm({ onDone }: { onDone: () => void }) {
  const create = useCrmAction('作成に失敗しました。');
  const [name, setName] = useState('');
  const [color, setColor] = useState(PRESET_COLORS[0]!.value);
  return (
    <form
      className="lc-card lc-crm-create"
      aria-labelledby="tag-create-title"
      onSubmit={async (event) => {
        event.preventDefault();
        if (await create.run('/admin/tags?create', { name: name.trim(), color })) {
          setName('');
          onDone();
        }
      }}
    >
      <h2 className="lc-card__title" id="tag-create-title">
        新規タグ
      </h2>
      <div className="lc-stack lc-stack--sm">
        {create.error && !create.fieldErrors.name && (
          <Notification type="error" title="操作を完了できませんでした" headingLevel={3}>
            <p>{create.error}</p>
          </Notification>
        )}
        <TextField
          label="タグ名"
          required
          maxLength={50}
          value={name}
          error={create.fieldErrors.name}
          onChange={(e) => setName(e.target.value)}
          data-autofocus
        />
        <Fieldset label="色" hint="色はタグの印に使います。名前で区別できるようにしてください。" error={create.fieldErrors.color}>
          <div className="lc-crm-colors">
            {PRESET_COLORS.map((preset) => (
              <label key={preset.value} className="lc-crm-color">
                <input
                  type="radio"
                  name="tag-color"
                  className="lc-radio__input"
                  value={preset.value}
                  checked={color.toLowerCase() === preset.value.toLowerCase()}
                  onChange={() => setColor(preset.value)}
                />
                <span className="lc-crm-tag__swatch" aria-hidden="true" style={{ backgroundColor: preset.value }} />
                <span>{preset.label}</span>
              </label>
            ))}
            <label className="lc-crm-color">
              <input
                type="color"
                className="lc-crm-color__picker"
                value={color}
                onChange={(e) => setColor(e.target.value.toUpperCase())}
              />
              <span>ほかの色（{color}）</span>
            </label>
          </div>
        </Fieldset>
        <div className="lc-cluster lc-cluster--sm">
          <Button type="submit" icon="plus" loading={create.pending} loadingText="作成中">
            作成
          </Button>
          <Button type="button" variant="tertiary" onClick={onDone}>
            やめる
          </Button>
        </div>
      </div>
    </form>
  );
}

function MileageDialog({ tag, onClose }: { tag: TagRow | null; onClose: () => void }) {
  const save = useCrmAction('マイルの保存に失敗しました。');
  const formId = 'tag-mileage-form';
  return (
    <Dialog
      open={tag !== null}
      onClose={onClose}
      title={tag ? `「${tag.name}」のマイル設定` : 'マイル設定'}
      description="タグが付いたときに本人と紹介者に付くマイルと、今後の行動に掛ける倍率です。保存すると、既に付いている友だちの分もさかのぼって付きます。"
      actions={
        <>
          <Button type="button" variant="tertiary" onClick={onClose}>
            キャンセル
          </Button>
          <Button type="submit" form={formId} loading={save.pending} loadingText="保存中">
            マイルを保存
          </Button>
        </>
      }
    >
      {tag && (
        <form
          id={formId}
          key={tag.id}
          className="lc-stack lc-stack--sm"
          noValidate
          onSubmit={async (event) => {
            event.preventDefault();
            const data = Object.fromEntries(new FormData(event.currentTarget));
            if (await save.run('/admin/tags?saveMileage', { ...data, tagId: tag.id })) onClose();
          }}
        >
          {save.error && Object.keys(save.fieldErrors).length === 0 && (
            <Notification type="error" title="保存できませんでした" headingLevel={3}>
              <p>{save.error}</p>
            </Notification>
          )}
          <TextField
            label="獲得マイル"
            name="rewardMiles"
            inputMode="numeric"
            defaultValue={String(tag.mileageReward)}
            hint="0 以上の整数。"
            error={save.fieldErrors.rewardMiles}
          />
          <TextField
            label="紹介者マイル"
            name="referralRewardMiles"
            inputMode="numeric"
            defaultValue={String(tag.referralMileageReward)}
            hint="0 以上の整数。"
            error={save.fieldErrors.referralRewardMiles}
          />
          <TextField
            label="行動倍率（倍）"
            name="multiplier"
            inputMode="decimal"
            defaultValue={tag.mileageMultiplierBps === null ? '' : String(tag.mileageMultiplierBps / 10_000)}
            hint="0.1 から 10 まで。使わないときは空にします。"
            error={save.fieldErrors.multiplier}
          />
          <TextField
            label="優先度"
            name="multiplierPriority"
            inputMode="numeric"
            defaultValue={String(tag.mileageMultiplierPriority)}
            hint="0 以上の整数。倍率のタグが複数付いているときは、大きいほうを使います。"
            error={save.fieldErrors.multiplierPriority}
          />
        </form>
      )}
    </Dialog>
  );
}

export default function TagsPage({ tags, canManage, failed }: Props) {
  const [creating, setCreating] = useState(false);
  const [mileageTag, setMileageTag] = useState<TagRow | null>(null);
  const [deleting, setDeleting] = useState<TagRow | null>(null);
  const remove = useCrmAction('削除に失敗しました。');

  const columns: DataTableColumn<TagRow>[] = [
    { key: 'name', header: 'タグ', rowHeader: true, cell: (t) => <TagChip name={t.name} color={t.color} /> },
    { key: 'friends', header: '友だち数', align: 'end', cell: (t) => `${formatCount(t.friendCount ?? 0)} 人` },
    { key: 'created', header: '作成日', cell: (t) => formatDate(t.createdAt) },
    { key: 'reward', header: '獲得マイル', align: 'end', cell: (t) => formatCount(t.mileageReward) },
    { key: 'referral', header: '紹介者マイル', align: 'end', cell: (t) => formatCount(t.referralMileageReward) },
    { key: 'multiplier', header: '行動倍率', align: 'end', cell: (t) => multiplierText(t.mileageMultiplierBps) },
    { key: 'priority', header: '優先度', align: 'end', cell: (t) => formatCount(t.mileageMultiplierPriority) },
  ];
  if (canManage) {
    columns.push({
      key: 'actions',
      header: '操作',
      cell: (t) => (
        <div className="lc-crm-cell-actions">
          <Button variant="secondary" size="sm" icon="edit" onClick={() => setMileageTag(t)}>
            マイル設定<span className="lc-visually-hidden">（{t.name}）</span>
          </Button>
          <Button variant="danger" size="sm" icon="trash" onClick={() => setDeleting(t)}>
            削除<span className="lc-visually-hidden">（{t.name}）</span>
          </Button>
        </div>
      ),
    });
  }

  const newButton = (
    <Button icon="plus" onClick={() => setCreating(true)} aria-expanded={creating}>
      新規タグ
    </Button>
  );

  return (
    <div className="lc-stack">
      <PageHeader
        title="タグ管理"
        description="本人のタグ獲得マイル、紹介者マイル、今後の行動倍率を管理します。タグはすべての LINE アカウントで共通です。"
        actions={!creating ? newButton : undefined}
      />
      {remove.error && (
        <Notification type="error" title="操作を完了できませんでした" onDismiss={remove.reset}>
          <p>{remove.error}</p>
        </Notification>
      )}
      {creating && <CreateTagForm onDone={() => setCreating(false)} />}
      {failed ? (
        <ErrorState title="操作を完了できませんでした" description="読み込みに失敗しました。しばらくしてから、もう一度読み込んでください。" />
      ) : tags.length === 0 ? (
        <EmptyState
          title="タグがありません"
          description="最初のタグを作成すると、友だちの分類や自動化に利用できます。"
          action={!creating ? newButton : undefined}
        />
      ) : (
        <DataTable caption={`タグの一覧（${formatCount(tags.length)} 件）`} columns={columns} rows={tags} rowKey={(t) => t.id} />
      )}
      {!canManage && tags.length > 0 && (
        <p className="lc-text-muted">マイルの設定とタグの削除は、オーナーと管理者だけが行えます。</p>
      )}
      <MileageDialog tag={mileageTag} onClose={() => setMileageTag(null)} />
      <ConfirmDialog
        open={deleting !== null}
        title="タグを削除しますか？"
        confirmLabel="削除する"
        cancelLabel="キャンセル"
        danger
        pending={remove.pending}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          const ok = await remove.run('/admin/tags?delete', { tagId: deleting.id });
          setDeleting(null);
          if (!ok) return;
        }}
      >
        {deleting && (deleting.friendCount ?? 0) > 0 ? (
          <p>
            「{deleting.name}」は {formatCount(deleting.friendCount ?? 0)} 人の友だちに付与されています。削除すると全員から外れます。
          </p>
        ) : (
          <p>「{deleting?.name}」を削除します。この操作は取り消せません。</p>
        )}
      </ConfirmDialog>
    </div>
  );
}
