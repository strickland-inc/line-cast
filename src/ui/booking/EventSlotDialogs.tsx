// イベントの予約枠を足すダイアログ（1件と一括）。入力は日本時間、送るのは UTC の ISO。
import { useState } from 'react';
import { Button, Checkbox, Dialog, Fieldset, Notification, TextField } from '..';
import { jstToday } from './format';
import { MAX_BULK_SLOTS, generateBulkSlots, jstSlotIso, type GeneratedSlot, type TimePattern } from './event-slots';

const WEEKDAY_LABELS = ['日', '月', '火', '水', '木', '金', '土'];

interface SlotDialogProps {
  open: boolean;
  onClose: () => void;
  /** 送る。成功したら true */
  onSubmit: (slots: GeneratedSlot[]) => Promise<boolean>;
  pending: boolean;
}

/** 定員の欄。空は無制限。誤りなら文を返す */
function readCapacity(value: string): { capacity: number | null; error?: string } {
  if (value.trim() === '') return { capacity: null };
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) return { capacity: null, error: '定員は1以上の整数で入力してください' };
  return { capacity: n };
}

export function AddSlotDialog({ open, onClose, onSubmit, pending }: SlotDialogProps) {
  const [date, setDate] = useState(jstToday());
  const [start, setStart] = useState('10:00');
  const [end, setEnd] = useState('11:00');
  const [capacity, setCapacity] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const formId = 'add-slot-form';

  const submit = async () => {
    const next: Record<string, string> = {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) next.date = '日付を入力してください';
    if (!start) next.start = '開始時刻を入力してください';
    if (!end) next.end = '終了時刻を入力してください';
    else if (start && start >= end) next.end = '開始時刻は終了時刻より前にしてください';
    const cap = readCapacity(capacity);
    if (cap.error) next.capacity = cap.error;
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    const ok = await onSubmit([{ starts_at: jstSlotIso(date, start), ends_at: jstSlotIso(date, end), capacity: cap.capacity }]);
    if (ok) onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="予約枠を追加"
      description="日時は日本時間で入力します。"
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            キャンセル
          </Button>
          <Button type="submit" form={formId} loading={pending}>
            追加する
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="lc-stack lc-stack--sm"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <TextField label="日付" type="date" required value={date} onChange={(e) => setDate(e.target.value)} error={errors.date} />
        <div className="lc-booking-fields">
          <TextField label="開始" type="time" required value={start} onChange={(e) => setStart(e.target.value)} error={errors.start} />
          <TextField label="終了" type="time" required value={end} onChange={(e) => setEnd(e.target.value)} error={errors.end} />
        </div>
        <TextField
          label="定員"
          type="number"
          inputMode="numeric"
          min={1}
          width={6}
          hint="空欄なら無制限"
          value={capacity}
          onChange={(e) => setCapacity(e.target.value)}
          error={errors.capacity}
        />
      </form>
    </Dialog>
  );
}

export function BulkSlotDialog({ open, onClose, onSubmit, pending }: SlotDialogProps) {
  const today = jstToday();
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [patterns, setPatterns] = useState<TimePattern[]>([{ start: '10:00', end: '11:00' }]);
  const [capacity, setCapacity] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const formId = 'bulk-slot-form';

  const cap = readCapacity(capacity);
  const preview = generateBulkSlots({ startDate, endDate, weekdays, timePatterns: patterns, capacity: cap.capacity });

  const submit = async () => {
    const next: Record<string, string> = {};
    if (!startDate) next.startDate = '開始日を入力してください';
    if (!endDate) next.endDate = '終了日を入力してください';
    else if (startDate && startDate > endDate) next.endDate = '終了日は開始日以降にしてください';
    if (weekdays.length === 0) next.weekdays = '曜日を1つ以上選んでください';
    patterns.forEach((p, i) => {
      if (!p.start || !p.end || p.start >= p.end) next[`pattern${i}`] = '開始時刻は終了時刻より前にしてください';
    });
    if (cap.error) next.capacity = cap.error;
    if (Object.keys(next).length === 0 && preview.length === 0) next.form = '生成される枠が0件でした。条件を確認してください。';
    if (preview.length > MAX_BULK_SLOTS) next.form = `一度に追加できる枠は${MAX_BULK_SLOTS}件までです。期間を短くしてください。`;
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    const ok = await onSubmit(preview);
    if (ok) onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title="予約枠を一括で追加"
      description="期間・曜日・時刻の組み合わせから枠を作ります。日時は日本時間です。"
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            キャンセル
          </Button>
          <Button type="submit" form={formId} loading={pending}>
            {preview.length > 0 ? `${preview.length}件を追加する` : '追加する'}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="lc-stack lc-stack--sm"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {errors.form && (
          <Notification type="error" title="追加できません" headingLevel={3}>
            <p>{errors.form}</p>
          </Notification>
        )}
        <div className="lc-booking-fields">
          <TextField label="開始日" type="date" required value={startDate} onChange={(e) => setStartDate(e.target.value)} error={errors.startDate} />
          <TextField label="終了日" type="date" required value={endDate} onChange={(e) => setEndDate(e.target.value)} error={errors.endDate} />
        </div>
        <Fieldset label="曜日" required inline error={errors.weekdays}>
          {WEEKDAY_LABELS.map((label, day) => (
            <Checkbox
              key={label}
              label={`${label}曜日`}
              checked={weekdays.includes(day)}
              onChange={(e) =>
                setWeekdays(e.target.checked ? [...weekdays, day].sort((a, b) => a - b) : weekdays.filter((d) => d !== day))
              }
            />
          ))}
        </Fieldset>
        <Fieldset label="時刻" required hint="1日に複数の枠を作るときは、時刻を足してください。">
          {patterns.map((p, i) => (
            <div className="lc-event-pattern" key={i}>
              <TextField
                label={`時刻${i + 1}の開始`}
                type="time"
                value={p.start}
                onChange={(e) => setPatterns(patterns.map((q, j) => (j === i ? { ...q, start: e.target.value } : q)))}
              />
              <TextField
                label={`時刻${i + 1}の終了`}
                type="time"
                value={p.end}
                onChange={(e) => setPatterns(patterns.map((q, j) => (j === i ? { ...q, end: e.target.value } : q)))}
                error={errors[`pattern${i}`]}
              />
              {patterns.length > 1 && (
                <Button variant="tertiary" size="sm" icon="trash" onClick={() => setPatterns(patterns.filter((_, j) => j !== i))}>
                  時刻{i + 1}を外す
                </Button>
              )}
            </div>
          ))}
          <div>
            <Button variant="secondary" size="sm" icon="plus" onClick={() => setPatterns([...patterns, { start: '13:00', end: '14:00' }])}>
              時刻を足す
            </Button>
          </div>
        </Fieldset>
        <TextField
          label="定員（各枠に共通）"
          type="number"
          inputMode="numeric"
          min={1}
          width={6}
          hint="空欄なら無制限"
          value={capacity}
          onChange={(e) => setCapacity(e.target.value)}
          error={errors.capacity}
        />
        <p role="status" aria-live="polite">
          この条件で作られる枠: {preview.length}件
        </p>
      </form>
    </Dialog>
  );
}
