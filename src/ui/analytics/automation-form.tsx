// /admin/automations/new と /admin/automations/edit のフォーム。
// アクションと条件は JSON で書く。JSON の誤りはサーバーが欄ごとの日本語の文で返し、欄の下に出す。
import { useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '../Button';
import { Card } from '../layout';
import { Notification } from '../feedback';
import { Checkbox, RadioGroup, Select, Textarea, TextField } from '../form';
import { AUTOMATION_ACTION_TYPES, AUTOMATION_EVENT_TYPES, automationEventLabel } from './labels';
import { useServerAction } from './useServerAction';

export interface AutomationFormValues {
  name: string;
  description: string;
  eventType: string;
  actionsJson: string;
  conditionsJson: string;
  priority: string;
  isActive: boolean;
  scope: 'account' | 'all';
}

export const DEFAULT_AUTOMATION_VALUES: AutomationFormValues = {
  name: '',
  description: '',
  eventType: 'friend_add',
  actionsJson: '[{"type":"add_tag","params":{}}]',
  conditionsJson: '{}',
  priority: '0',
  isActive: true,
  scope: 'account',
};

export interface AutomationFormProps {
  mode: 'create' | 'edit';
  /** 送り先の action（'/admin/automations/new' や '/admin/automations/edit?id=…&update'） */
  actionUrl: string;
  initial: AutomationFormValues;
  /** 選択中のアカウントの名前（作成時の「このアカウントだけ」の説明） */
  accountName: string | null;
  /** 欄のほかに送る値（編集の id） */
  extraData?: Record<string, unknown>;
  /** 編集時: 保存したら呼ぶ */
  onSaved?: () => void;
  /** 取り消しの行き先（一覧へのリンク） */
  cancel: ReactNode;
}

const ACTION_HINT = `配列で書きます。type に使えるもの: ${AUTOMATION_ACTION_TYPES.map((t) => `${t.value}（${t.label}）`).join('、')}。`;

export function AutomationForm({ mode, actionUrl, initial, accountName, extraData, onSaved, cancel }: AutomationFormProps) {
  const [values, setValues] = useState<AutomationFormValues>(initial);
  const save = useServerAction();
  const set = <K extends keyof AutomationFormValues>(key: K, value: AutomationFormValues[K]) =>
    setValues((v) => ({ ...v, [key]: value }));

  const eventOptions: Array<{ value: string; label: string }> = AUTOMATION_EVENT_TYPES.map((t) => ({
    value: t.value,
    label: `${t.label}（${t.value}）`,
  }));
  if (!eventOptions.some((o) => o.value === values.eventType)) {
    eventOptions.push({ value: values.eventType, label: `${automationEventLabel(values.eventType)}（今の設定）` });
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const ok = await save.run(actionUrl, { ...values, ...extraData });
    if (ok) onSaved?.();
  };

  return (
    <form className="lc-an-form" onSubmit={submit} noValidate>
      {save.error && (
        <Notification type="error" title={mode === 'create' ? '作成できませんでした' : '保存できませんでした'}>
          <p>{save.error}</p>
        </Notification>
      )}
      <Card title="基本">
        <div className="lc-an-form">
          <TextField
            label="ルール名"
            required
            value={values.name}
            onChange={(e) => set('name', e.target.value)}
            error={save.fieldErrors.name}
            autoComplete="off"
          />
          <Textarea
            label="説明"
            hint="任意。一覧のルール名の下に出ます。"
            rows={2}
            value={values.description}
            onChange={(e) => set('description', e.target.value)}
            error={save.fieldErrors.description}
          />
          <div className="lc-an-form__grid">
            <Select
              label="イベントタイプ"
              required
              options={eventOptions}
              value={values.eventType}
              onChange={(e) => set('eventType', e.target.value)}
              error={save.fieldErrors.eventType}
            />
            <TextField
              label="優先度"
              hint="数が大きいルールから先に動きます。"
              inputMode="numeric"
              width={8}
              value={values.priority}
              onChange={(e) => set('priority', e.target.value)}
              error={save.fieldErrors.priority}
            />
          </div>
          {mode === 'create' ? (
            <RadioGroup
              label="対象のアカウント"
              name="scope"
              value={values.scope}
              onChange={(v) => set('scope', v as AutomationFormValues['scope'])}
              error={save.fieldErrors.scope}
              options={[
                {
                  value: 'account',
                  label: accountName ? `このアカウントだけ（${accountName}）` : 'このアカウントだけ',
                  hint: '選択中のアカウントのイベントでだけ動きます。',
                  disabled: !accountName,
                },
                { value: 'all', label: '全アカウント共通', hint: 'すべての LINE アカウントのイベントで動きます。' },
              ]}
            />
          ) : (
            <p className="lc-an-meta">
              対象のアカウント：{values.scope === 'all' ? '全アカウント共通' : (accountName ?? '個別のアカウント')}
              （作成後は変えられません）
            </p>
          )}
          <Checkbox
            label="有効にする"
            checked={values.isActive}
            onChange={(e) => set('isActive', e.target.checked)}
            hint="外すと保存だけして、イベントでは動きません。"
          />
        </div>
      </Card>
      <Card title="アクションと条件">
        <div className="lc-an-form">
          <Textarea
            label="アクション（JSON）"
            required
            hint={ACTION_HINT}
            rows={6}
            className="lc-an-json"
            spellCheck={false}
            value={values.actionsJson}
            onChange={(e) => set('actionsJson', e.target.value)}
            error={save.fieldErrors.actionsJson}
          />
          <Textarea
            label="条件（JSON）"
            hint='オブジェクトで書きます。条件が無ければ {} のままにします。例 {"keyword":"予約"}'
            rows={4}
            className="lc-an-json"
            spellCheck={false}
            value={values.conditionsJson}
            onChange={(e) => set('conditionsJson', e.target.value)}
            error={save.fieldErrors.conditionsJson}
          />
        </div>
      </Card>
      <div className="lc-an-form__actions">
        {cancel}
        <Button type="submit" loading={save.pending}>
          {mode === 'create' ? '作成する' : '保存する'}
        </Button>
      </div>
    </form>
  );
}
