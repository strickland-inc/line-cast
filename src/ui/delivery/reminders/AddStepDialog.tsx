// ステップの追加。送る時刻は「日、時間、分」と「前、後」で入れ、保存は分の整数（負なら前）で送る。
import { useEffect, useState } from 'react';
import { Button } from '../../Button';
import { Dialog } from '../../Dialog';
import { Notification } from '../../feedback';
import { Fieldset, RadioGroup, TextField } from '../../form';
import { MessageEditor, type MessageValue } from '../MessageEditor';
import { validateMessageContent } from '../messages';
import { imageUploader, type useRunAction } from '../useRunAction';
import { formatOffset, joinOffset, MAX_OFFSET_MINUTES, splitOffset, type OffsetDirection } from './offset';

type Run = ReturnType<typeof useRunAction>['run'];

export interface AddStepDialogProps {
  open: boolean;
  onClose: () => void;
  reminder: { id: string; name: string } | null;
  run: Run;
  pending: boolean;
  error: string | null;
}

const DEFAULT_OFFSET = -60;
const EMPTY: MessageValue = { type: 'text', content: '' };

function toCount(value: string): number {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function AddStepDialog({ open, onClose, reminder, run, pending, error }: AddStepDialogProps) {
  const initial = splitOffset(DEFAULT_OFFSET);
  const [days, setDays] = useState(String(initial.days));
  const [hours, setHours] = useState(String(initial.hours));
  const [minutes, setMinutes] = useState(String(initial.minutes));
  const [direction, setDirection] = useState<OffsetDirection>(initial.direction);
  const [message, setMessage] = useState<MessageValue>(EMPTY);
  const [errors, setErrors] = useState<{ offset?: string; content?: string }>({});

  useEffect(() => {
    if (open) {
      setDays(String(initial.days));
      setHours(String(initial.hours));
      setMinutes(String(initial.minutes));
      setDirection(initial.direction);
      setMessage(EMPTY);
      setErrors({});
    }
  }, [open]);

  const offsetMinutes = joinOffset({ days: toCount(days), hours: toCount(hours), minutes: toCount(minutes), direction });

  const submit = async () => {
    if (!reminder) return;
    const next: typeof errors = {};
    if (Math.abs(offsetMinutes) > MAX_OFFSET_MINUTES) next.offset = '送る時刻は基準時刻の前後 365 日以内にしてください。';
    const problem = validateMessageContent(message.type, message.content);
    if (problem) next.content = problem;
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    const res = await run('add-step', '/admin/reminders?addStep', {
      data: { reminderId: reminder.id, offsetMinutes, messageType: message.type, messageContent: message.content },
      success: `「${reminder.name}」にステップを追加しました。`,
    });
    if (res) onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title="ステップの追加"
      description={reminder ? `「${reminder.name}」に、基準時刻からの相対時刻で送るメッセージを足します。追加したステップは編集できないので、直すときは削除して作り直します。` : undefined}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            キャンセル
          </Button>
          <Button onClick={submit} loading={pending}>
            追加する
          </Button>
        </>
      }
    >
      <form
        className="lc-stack lc-stack--sm"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {error && (
          <Notification type="error" title="追加できませんでした" headingLevel={3}>
            <p>{error}</p>
          </Notification>
        )}
        <Fieldset label="送る時刻" required error={errors.offset} hint="すべて 0 にすると、基準時刻ちょうどに送ります。">
          <div className="lc-reminder-offset">
            <TextField label="日" type="number" inputMode="numeric" min={0} width={5} value={days} onChange={(e) => setDays(e.target.value)} />
            <TextField label="時間" type="number" inputMode="numeric" min={0} width={5} value={hours} onChange={(e) => setHours(e.target.value)} />
            <TextField label="分" type="number" inputMode="numeric" min={0} width={5} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
          </div>
          <RadioGroup
            label="基準時刻より"
            name="reminder-offset-direction"
            inline
            value={direction}
            onChange={(v) => setDirection(v as OffsetDirection)}
            options={[
              { value: 'before', label: '前' },
              { value: 'after', label: '後' },
            ]}
          />
          <p className="lc-reminder-offset__summary" role="status">
            送る時刻：基準時刻の<strong>{formatOffset(offsetMinutes)}</strong>（{offsetMinutes} 分）
          </p>
        </Fieldset>
        <MessageEditor name="reminder-step-type" value={message} onChange={setMessage} error={errors.content} onUploadImage={imageUploader(run, '/admin/reminders?uploadImage')} />
      </form>
    </Dialog>
  );
}
