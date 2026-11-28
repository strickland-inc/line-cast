import { Link, useForm } from '@void/react';
import type { Href } from 'void/routes';
import { Button } from '../Button';
import { DataTable, type DataTableColumn } from '../DataTable';
import { Notification } from '../feedback';
import { Checkbox, TextField } from '../form';
import { VisuallyHidden } from '../VisuallyHidden';
import { ActionForm } from './ActionForm';
import { formatYen } from './format';
import { renderFormError } from './page-action';
import { formRowsFrom, MAX_OVERRIDE_MINUTES, MAX_OVERRIDE_PRICE, type MenuStaffFormRow, type MenuStaffRow } from './staff-model';
import { StaffPerson } from './StaffPerson';

export interface MenuStaffFormProps {
  menu: { id: string; duration_minutes: number; buffer_after_minutes: number; base_price: number };
  rows: MenuStaffRow[];
}

interface MenuStaffFormData {
  menu_id: string;
  rows: MenuStaffFormRow[];
}

/**
 * このメニューを、どのスタッフが提供するかと、所要時間・料金の上書き。
 * 行は staff_id でスタッフの情報と結ぶ（保存のあと loader が取り直しても、入力中の値は消えない）。
 */
export function MenuStaffForm({ menu, rows }: MenuStaffFormProps) {
  const form = useForm(
    '/admin/booking/menus/staff?save',
    { menu_id: menu.id, rows: formRowsFrom(rows) } as never,
    { throwOnError: false },
  );
  const data = form.data as unknown as MenuStaffFormData;
  const errors = form.errors as Record<string, string | undefined>;
  const info = new Map(rows.map((r) => [r.staff_id, r]));
  const setRow = (index: number, patch: Partial<MenuStaffFormRow>) =>
    (form.setData as (k: string, v: unknown) => void)(
      'rows',
      data.rows.map((r, i) => (i === index ? { ...r, ...patch } : r)),
    );
  const lines = data.rows.flatMap((row, index) => {
    const staff = info.get(row.staff_id);
    return staff ? [{ row, staff, index }] : [];
  });
  type Line = (typeof lines)[number];

  const columns: DataTableColumn<Line>[] = [
    {
      key: 'staff',
      header: 'スタッフ',
      rowHeader: true,
      cell: ({ staff }) => (
        <StaffPerson
          displayName={staff.display_name}
          name={staff.name}
          imageUrl={staff.profile_image_url}
          notes={[
            ...(staff.is_designation_optional === 1 ? ['指名なし枠'] : []),
            ...(staff.is_active === 1 ? [] : ['無効（予約を受けていません）']),
          ]}
        />
      ),
    },
    {
      key: 'offered',
      header: '提供する',
      align: 'center',
      cell: ({ row, staff, index }) => (
        <Checkbox
          className="lc-bstaff-table-check"
          label={<VisuallyHidden>{staff.display_name}がこのメニューを提供する</VisuallyHidden>}
          checked={row.is_offered}
          onChange={(e) => setRow(index, { is_offered: e.target.checked })}
        />
      ),
    },
    {
      key: 'duration',
      header: '所要時間の上書き（分）',
      cell: ({ row, staff, index }) => (
        <TextField
          className="lc-bstaff-bare"
          label={`${staff.display_name}の所要時間の上書き（分）`}
          type="number"
          inputMode="numeric"
          min={1}
          max={MAX_OVERRIDE_MINUTES}
          size="sm"
          width={8}
          placeholder={String(menu.duration_minutes)}
          disabled={!row.is_offered}
          value={row.override_duration_minutes}
          onChange={(e) => setRow(index, { override_duration_minutes: e.target.value })}
          error={errors[`rows.${index}.override_duration_minutes`]}
        />
      ),
    },
    {
      key: 'price',
      header: '料金の上書き（円）',
      cell: ({ row, staff, index }) => (
        <TextField
          className="lc-bstaff-bare"
          label={`${staff.display_name}の料金の上書き（円）`}
          type="number"
          inputMode="numeric"
          min={0}
          max={MAX_OVERRIDE_PRICE}
          size="sm"
          width={10}
          placeholder={String(menu.base_price)}
          disabled={!row.is_offered}
          value={row.override_price}
          onChange={(e) => setRow(index, { override_price: e.target.value })}
          error={errors[`rows.${index}.override_price`]}
        />
      ),
    },
  ];

  return (
    <ActionForm form={form} className="lc-bstaff-form" noValidate renderError={renderFormError()}>
      <div className="lc-stack">
      <p className="lc-text-muted">
        提供しないスタッフの行は、所要時間と料金を入力できません。空欄のままにすると、メニューの基本値（{menu.duration_minutes}分、
        {formatYen(menu.base_price) || '0円'}）になります。
      </p>
      <DataTable
        caption="スタッフごとの提供と上書き"
        hideCaption
        columns={columns}
        rows={lines}
        rowKey={({ staff }) => staff.staff_id}
        className="lc-bstaff-table"
        rowClassName={({ row }) => (row.is_offered ? undefined : 'lc-bstaff-row--off')}
      />
      {form.wasSuccessful && !form.hasChanges && (
        <Notification type="success" title="保存しました" headingLevel={2}>
          <p>スタッフごとの提供と上書きを保存しました。</p>
        </Notification>
      )}
      <div className="lc-cluster">
        <Button type="submit" loading={form.pending} disabled={lines.length === 0}>
          保存する
        </Button>
        <Link className="lc-bstaff-back" href={'/admin/booking/menus' as Href}>
          メニューの一覧へ戻る
        </Link>
        {form.hasChanges && <span className="lc-text-muted">保存していない変更があります。</span>}
      </div>
      </div>
    </ActionForm>
  );
}
