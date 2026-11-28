import { Button } from '../Button';
import { DataTable, type DataTableColumn } from '../DataTable';
import { formatJstDate } from './format';
import type { ShiftRow } from './staff-model';

/** 日付は YYYY-MM-DD。日本時間の0時として曜日つきで書く */
function dayText(workDate: string): string {
  return formatJstDate(`${workDate}T00:00:00+09:00`, workDate);
}

export interface ShiftListProps {
  shifts: ShiftRow[];
  today: string;
  onDelete: (shift: ShiftRow) => void;
}

/** 日付別の応急枠。同じ日付では、毎週の受付時間より優先される。画面からは削除だけできる */
export function ShiftList({ shifts, today, onDelete }: ShiftListProps) {
  const columns: DataTableColumn<ShiftRow>[] = [
    {
      key: 'date',
      header: '日付',
      rowHeader: true,
      cell: (s) => (
        <>
          {dayText(s.work_date)}
          {s.work_date === today && <span className="lc-bstaff-today">（今日）</span>}
        </>
      ),
    },
    {
      key: 'time',
      header: '時間',
      cell: (s) => `${s.start_time}〜${s.end_time}`,
    },
    {
      key: 'actions',
      header: '操作',
      align: 'end',
      cell: (s) => (
        <Button
          variant="tertiary"
          size="sm"
          icon="trash"
          onClick={() => onDelete(s)}
          aria-label={`${dayText(s.work_date)} ${s.start_time}〜${s.end_time}の応急枠を削除`}
        >
          削除
        </Button>
      ),
    },
  ];
  return (
    <DataTable
      caption="応急枠の一覧"
      hideCaption
      columns={columns}
      rows={shifts}
      rowKey={(s) => s.id}
      empty="応急枠はありません。毎週の受付時間が、そのまま予約枠として使われます。"
    />
  );
}
