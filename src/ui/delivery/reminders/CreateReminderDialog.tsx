// 「新規リマインダー」のダイアログ。名前と説明だけ。ステップは作ったあとに足す。
import { useEffect, useState } from 'react';
import { Button } from '../../Button';
import { Dialog } from '../../Dialog';
import { Notification } from '../../feedback';
import { TextField, Textarea } from '../../form';
import type { useRunAction } from '../useRunAction';

type Run = ReturnType<typeof useRunAction>['run'];

export interface CreateReminderDialogProps {
  open: boolean;
  onClose: () => void;
  run: Run;
  pending: boolean;
  error: string | null;
}

export function CreateReminderDialog({ open, onClose, run, pending, error }: CreateReminderDialogProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [nameError, setNameError] = useState<string | undefined>();

  useEffect(() => {
    if (open) {
      setName('');
      setDescription('');
      setNameError(undefined);
    }
  }, [open]);

  const submit = async () => {
    const trimmed = name.trim();
    const problem = !trimmed ? 'リマインダー名を入力してください。' : trimmed.length > 100 ? 'リマインダー名は 100 字以内にしてください。' : undefined;
    setNameError(problem);
    if (problem) return;
    const res = await run('create', '/admin/reminders?create', { data: { name: trimmed, description }, success: `「${trimmed}」を作りました。行を開いて、ステップを足してください。` });
    if (res) onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="新規リマインダー"
      description="基準時刻（予約日時など）からの相対時刻でメッセージを送ります。"
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            キャンセル
          </Button>
          <Button onClick={submit} loading={pending}>
            作成する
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
          <Notification type="error" title="作成できませんでした" headingLevel={3}>
            <p>{error}</p>
          </Notification>
        )}
        <TextField label="リマインダー名" required maxLength={100} value={name} error={nameError} onChange={(e) => setName(e.target.value)} />
        <Textarea label="説明" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} hint="管理用のメモ。友だちには届きません。" />
      </form>
    </Dialog>
  );
}
