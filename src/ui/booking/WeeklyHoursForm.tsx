import { useForm } from '@void/react';
import { Button } from '../Button';
import { DataTable, type DataTableColumn } from '../DataTable';
import { Notification } from '../feedback';
import { Checkbox, TextField } from '../form';
import { VisuallyHidden } from '../VisuallyHidden';
import { ActionForm } from './ActionForm';
import { renderFormError } from './page-action';
import { weekdayName, type DayHours } from './staff-model';

export interface WeeklyHoursFormProps {
  staffId: string;
  weekly: DayHours[];
}

interface WeeklyFormData {
  staff_id: string;
  days: DayHours[];
}

/** 毎週の受付時間。受付する曜日にチェックを付け、開始と終了の時刻を決める。保存すると、先の日付すべてに適用される */
export function WeeklyHoursForm({ staffId, weekly }: WeeklyHoursFormProps) {
  const form = useForm('/admin/booking/staff/shifts?saveWeekly', { staff_id: staffId, days: weekly } as never, {
    throwOnError: false,
  });
  const data = form.data as unknown as WeeklyFormData;
  const errors = form.errors as Record<string, string | undefined>;
  const setDay = (index: number, patch: Partial<DayHours>) =>
    (form.setData as (k: string, v: unknown) => void)(
      'days',
      data.days.map((d, i) => (i === index ? { ...d, ...patch } : d)),
    );
  const lines = data.days.map((day, index) => ({ day, index }));
  type Line = (typeof lines)[number];

  const columns: DataTableColumn<Line>[] = [
    {
      key: 'weekday',
      header: '曜日（受付する日にチェック）',
      rowHeader: true,
      cell: ({ day, index }) => (
        <Checkbox
          className="lc-bstaff-table-check"
          label={weekdayName(day.weekday)}
          checked={day.enabled}
          onChange={(e) => setDay(index, { enabled: e.target.checked })}
        />
      ),
    },
    {
      key: 'start',
      header: '開始時刻',
      cell: ({ day, index }) =>
        day.enabled ? (
          <TextField
            className="lc-bstaff-bare"
            label={`${weekdayName(day.weekday)}の開始時刻`}
            type="time"
            size="sm"
            width={12}
            required
            value={day.start}
            onChange={(e) => setDay(index, { start: e.target.value })}
            error={errors[`days.${index}.start`]}
          />
        ) : (
          <span className="lc-text-muted">受付しない</span>
        ),
    },
    {
      key: 'end',
      header: '終了時刻',
      cell: ({ day, index }) =>
        day.enabled ? (
          <TextField
            className="lc-bstaff-bare"
            label={`${weekdayName(day.weekday)}の終了時刻`}
            type="time"
            size="sm"
            width={12}
            required
            value={day.end}
            onChange={(e) => setDay(index, { end: e.target.value })}
            error={errors[`days.${index}.end`]}
          />
        ) : (
          <>
            <span aria-hidden="true">―</span>
            <VisuallyHidden>{weekdayName(day.weekday)}は受付しません</VisuallyHidden>
          </>
        ),
    },
  ];

  return (
    <ActionForm form={form} className="lc-bstaff-form" noValidate renderError={renderFormError()}>
      <div className="lc-stack lc-stack--sm">
      <p className="lc-text-muted">一度保存すると、これから先の日付すべてに自動で適用されます。週数や終了日はありません。</p>
      <DataTable caption="曜日ごとの受付時間" hideCaption columns={columns} rows={lines} rowKey={({ day }) => String(day.weekday)} className="lc-bstaff-table" />
      {form.wasSuccessful && !form.hasChanges && (
        <Notification type="success" title="受付時間を保存しました" headingLevel={3}>
          <p>毎週この時間で予約枠が作られます。</p>
        </Notification>
      )}
      <div className="lc-cluster">
        <Button type="submit" loading={form.pending}>
          受付時間を保存
        </Button>
        {form.hasChanges && <span className="lc-text-muted">保存していない変更があります。</span>}
      </div>
      </div>
    </ActionForm>
  );
}
