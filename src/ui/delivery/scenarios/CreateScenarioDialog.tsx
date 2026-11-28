// 「新規シナリオ」のダイアログ。手順1で配信方式、手順2で名前と開始条件を決め、作成して詳細へ移る。
import { Link } from '@void/react';
import { useEffect, useState } from 'react';
import type { Href } from 'void/routes';
import { Button } from '../../Button';
import { Dialog } from '../../Dialog';
import { Notification } from '../../feedback';
import { RadioGroup, Select, TextField, Textarea } from '../../form';
import type { useRunAction } from '../useRunAction';
import { DELIVERY_MODE_HINT, DELIVERY_MODE_LABEL, TRIGGER_LABEL } from './labels';

type Run = ReturnType<typeof useRunAction>['run'];

export interface CreateScenarioDialogProps {
  open: boolean;
  onClose: () => void;
  tags: Array<{ id: string; name: string }>;
  run: Run;
  pending: boolean;
  /** action の誤り（ダイアログの中に出す） */
  error: string | null;
  /** 開始条件の初期値（友だち追加時設定から開くときは friend_add） */
  defaultTrigger?: 'friend_add' | 'tag_added' | 'manual';
  /** 作成の action。既定は /admin/scenarios?create */
  actionUrl?: string;
  /** 名前の初期値 */
  defaultName?: string;
  /** action に足す値（作成先のアカウントなど） */
  extraData?: Record<string, unknown>;
  /** 開始条件を defaultTrigger に固定する（友だち追加時設定） */
  lockTrigger?: boolean;
  /** 手順2の補足 */
  note?: string;
}

const MODE_OPTIONS = ['elapsed', 'absolute_time', 'relative'].map((m) => ({
  value: m,
  label: DELIVERY_MODE_LABEL[m]!,
  hint: DELIVERY_MODE_HINT[m],
}));

export function CreateScenarioDialog({
  open,
  onClose,
  tags,
  run,
  pending,
  error,
  defaultTrigger = 'friend_add',
  actionUrl = '/admin/scenarios?create',
  defaultName = '',
  extraData,
  lockTrigger,
  note,
}: CreateScenarioDialogProps) {
  const [step, setStep] = useState<1 | 2>(1);
  const [mode, setMode] = useState('elapsed');
  const [name, setName] = useState(defaultName);
  const [description, setDescription] = useState('');
  const [trigger, setTrigger] = useState<string>(defaultTrigger);
  const [tagId, setTagId] = useState('');
  const [errors, setErrors] = useState<{ name?: string; tag?: string }>({});

  useEffect(() => {
    if (open) {
      setStep(1);
      setName(defaultName);
      setDescription('');
      setTrigger(defaultTrigger);
      setTagId('');
      setErrors({});
    }
  }, [open, defaultName, defaultTrigger]);

  const submit = async () => {
    const next: typeof errors = {};
    if (!name.trim()) next.name = 'シナリオ名を入力してください。';
    else if (name.trim().length > 100) next.name = 'シナリオ名は 100 字以内にしてください。';
    if (trigger === 'tag_added' && !tagId) next.tag = 'きっかけにするタグを選んでください。';
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    await run('create', actionUrl, {
      data: { ...extraData, name: name.trim(), description, triggerType: trigger, triggerTagId: trigger === 'tag_added' ? tagId : null, deliveryMode: mode },
    });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={step === 1 ? '新規シナリオの配信方式' : '新規シナリオの名前と開始条件'}
      description={step === 1 ? '手順 1 / 2' : '手順 2 / 2'}
      actions={
        step === 1 ? (
          <>
            <Button variant="secondary" onClick={onClose}>
              キャンセル
            </Button>
            <Button onClick={() => setStep(2)} iconEnd="chevron-right">
              次へ
            </Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={() => setStep(1)} icon="chevron-left">
              戻る
            </Button>
            <Button onClick={submit} loading={pending}>
              作成して編集へ
            </Button>
          </>
        )
      }
    >
      {step === 1 ? (
        <RadioGroup
          label="ステップをいつ送るか"
          name="delivery-mode"
          required
          value={mode}
          onChange={setMode}
          options={MODE_OPTIONS}
          hint="作成したあとは変えられません。"
        />
      ) : (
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
          <p>
            配信方式：<strong>{DELIVERY_MODE_LABEL[mode]}</strong>
          </p>
          <TextField label="シナリオ名" required value={name} maxLength={100} error={errors.name} onChange={(e) => setName(e.target.value)} />
          <Textarea label="説明" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} hint="管理用のメモ。友だちには届きません。" />
          {note && <p>{note}</p>}
          {lockTrigger ? (
            <p>
              開始条件：<strong>{TRIGGER_LABEL[trigger]}</strong>
            </p>
          ) : (
          <RadioGroup
            label="開始条件"
            name="trigger-type"
            required
            value={trigger}
            onChange={setTrigger}
            options={Object.entries(TRIGGER_LABEL).map(([value, label]) => ({
              value,
              label,
              hint:
                value === 'friend_add'
                  ? '友だち追加の直後に始まります。'
                  : value === 'tag_added'
                    ? '選んだタグが付いたときに始まります。'
                    : 'オートメーションや API から登録したときだけ始まります。',
            }))}
          />
          )}
          {trigger === 'tag_added' &&
            (tags.length === 0 ? (
              <Notification type="warning" title="タグがまだありません" headingLevel={3} announce="none">
                <p>
                  先に<Link href={"/admin/tags" as Href}>タグ管理</Link>でタグを作ってください。
                </p>
              </Notification>
            ) : (
              <Select
                label="きっかけにするタグ"
                required
                placeholder="選んでください"
                value={tagId}
                error={errors.tag}
                onChange={(e) => setTagId(e.target.value)}
                options={tags.map((t) => ({ value: t.id, label: t.name }))}
              />
            ))}
        </form>
      )}
    </Dialog>
  );
}
