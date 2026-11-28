// 「友だちに表示」。LINE に登録したメニューを、全員、タグの友だち、全員のデフォルトのどれかに割り当てる。
// 結果（人数と回数）は、ダイアログの中に出す。「全員のデフォルト」は同じダイアログの 2 段目で確かめる。
import { useEffect, useState } from 'react';
import { Button } from '../../Button';
import { Dialog } from '../../Dialog';
import { Notification } from '../../feedback';
import { RadioGroup, Select } from '../../form';
import type { useRunAction } from '../useRunAction';

type Run = ReturnType<typeof useRunAction>['run'];

export interface ApplyResult {
  mode: 'bulk-link' | 'set-default';
  total: number;
  chunks: number;
  message?: string;
}

export interface ApplyDialogProps {
  open: boolean;
  onClose: () => void;
  group: { id: string; name: string } | null;
  tags: Array<{ id: string; name: string }>;
  run: Run;
  pending: boolean;
  error: string | null;
  actionUrl?: string;
}

export function ApplyDialog({ open, onClose, group, tags, run, pending, error, actionUrl = '/admin/rich-menus?apply' }: ApplyDialogProps) {
  const [mode, setMode] = useState('all');
  const [tagId, setTagId] = useState('');
  const [step, setStep] = useState<'config' | 'confirm' | 'done'>('config');
  const [result, setResult] = useState<ApplyResult | null>(null);
  const [tagError, setTagError] = useState<string | undefined>();

  useEffect(() => {
    if (open) {
      setMode('all');
      setTagId('');
      setStep('config');
      setResult(null);
      setTagError(undefined);
    }
  }, [open]);

  if (!group) return null;

  const submit = async () => {
    if (mode === 'tag' && !tagId) {
      setTagError('対象のタグを選んでください。');
      return;
    }
    if (mode === 'default' && step === 'config') {
      setStep('confirm');
      return;
    }
    const res = await run('apply', actionUrl, { data: { groupId: group.id, mode, tagId: mode === 'tag' ? tagId : null } });
    const value = res?.result as { kind?: string; apply?: ApplyResult } | undefined;
    if (value?.kind === 'richMenuApply' && value.apply) {
      setResult(value.apply);
      setStep('done');
    } else if (!res) setStep('config');
  };

  const resultText = (r: ApplyResult) =>
    r.mode === 'set-default'
      ? '全員のデフォルトに設定しました。新しい友だちにも表示されます。'
      : r.total === 0
        ? '対象の友だちがいませんでした。'
        : `${r.total} 人の友だちに表示するよう LINE へ依頼しました（${r.chunks} 回に分けて送信）。`;

  return (
    <Dialog
      open={open}
      onClose={() => !pending && onClose()}
      size="md"
      title="友だちにこのメニューを表示"
      description={`「${group.name}」`}
      actions={
        step === 'done' ? (
          <Button onClick={onClose}>閉じる</Button>
        ) : step === 'confirm' ? (
          <>
            <Button variant="secondary" onClick={() => setStep('config')} disabled={pending}>戻る</Button>
            <Button onClick={submit} loading={pending}>全員のデフォルトに設定する</Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>キャンセル</Button>
            <Button onClick={submit} loading={pending}>{mode === 'default' ? '次へ' : '実行する'}</Button>
          </>
        )
      }
    >
      {error && step !== 'done' && (
        <Notification type="error" title="適用できませんでした" headingLevel={3}>
          <p>{error}</p>
        </Notification>
      )}
      {step === 'config' && (
        <div className="lc-stack lc-stack--sm">
          <RadioGroup
            label="表示する友だち"
            name="rm-apply-mode"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'all', label: 'このアカウントの全員に適用', hint: '今、友だちになっている全員に表示します。これから友だちになる人には表示されません。' },
              { value: 'tag', label: 'タグで絞り込んで適用', hint: '選んだタグが付いている友だちだけに表示します。', disabled: tags.length === 0 },
              { value: 'default', label: '全員のデフォルトに設定する', hint: 'これから友だちになる人も含め、全員に自動で表示します。ほかのメニューのデフォルトは外れます。' },
            ]}
          />
          {mode === 'tag' && (
            <Select label="対象のタグ" required value={tagId} placeholder="選んでください" error={tagError} options={tags.map((t) => ({ value: t.id, label: t.name }))} onChange={(e) => { setTagId(e.target.value); setTagError(undefined); }} />
          )}
          {tags.length === 0 && <p>タグがまだないので、タグでの絞り込みは選べません。</p>}
        </div>
      )}
      {step === 'confirm' && (
        <Notification type="warning" title="全員のデフォルトに設定しますか" headingLevel={3} announce="none">
          <p>これから友だちになる人を含む全員にこのメニューが表示されます。同じアカウントのほかのメニューのデフォルトは外れます。</p>
        </Notification>
      )}
      {step === 'done' && result && (
        <Notification type="success" title="完了しました" headingLevel={3}>
          <p>{resultText(result)}</p>
        </Notification>
      )}
    </Dialog>
  );
}
