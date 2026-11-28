// シナリオのステップの追加と編集のフォーム。配信タイミング（配信方式ごと）、本文（直接入力かテンプレート）、
// 到達時に付けるタグ、条件分岐（条件に合わないときの飛び先）を扱う。
import { useState } from 'react';
import { Button } from '../../Button';
import { Fieldset, RadioGroup, Select, TextField } from '../../form';
import { MessageEditor, type MessageValue } from '../MessageEditor';
import { MessagePreview } from '../MessagePreview';
import { parseJsonObject, validateMessageContent, type MessageType } from '../messages';
import { CONDITION_LABEL } from './labels';

export interface StepFormStep {
  id: string;
  stepOrder: number;
  delayMinutes: number;
  offsetDays: number | null;
  offsetMinutes: number | null;
  deliveryTime: string | null;
  messageType: string;
  messageContent: string;
  conditionType: string | null;
  conditionValue: string | null;
  nextStepOnFalse: number | null;
  templateId: string | null;
  onReachTagId: string | null;
}

export interface StepFormTemplate {
  id: string;
  name: string;
  messageType: string;
  messageContent: string;
}

export interface StepFormProps {
  mode: string;
  /** 編集するステップ。無ければ追加 */
  step?: StepFormStep;
  /** 追加のときの番号の初期値 */
  nextOrder: number;
  /** 分岐の飛び先に選べるステップの番号（このステップより後） */
  stepOrders: number[];
  templates: StepFormTemplate[] | null;
  tags: Array<{ id: string; name: string }> | null;
  pending: boolean;
  onSubmit: (data: Record<string, unknown>) => void;
  onCancel: () => void;
  onUploadImage?: (file: File) => Promise<string | null>;
}

interface Errors {
  stepOrder?: string;
  timing?: string;
  template?: string;
  content?: string;
  condition?: string;
}

function initialMessage(step?: StepFormStep): MessageValue {
  if (!step) return { type: 'text', content: '' };
  if (step.messageType === 'flex') {
    const parsed = parseJsonObject(step.messageContent);
    const container = parsed?.type === 'flex' ? (parsed.contents as Record<string, unknown> | undefined) : parsed;
    return { type: container?.type === 'carousel' ? 'carousel' : 'flex', content: step.messageContent };
  }
  return { type: (['text', 'image'].includes(step.messageType) ? step.messageType : 'text') as MessageType, content: step.messageContent };
}

function parseMetadata(value: string | null): { key: string; value: string } {
  if (!value) return { key: '', value: '' };
  try {
    const parsed = JSON.parse(value) as { key?: unknown; value?: unknown };
    return { key: typeof parsed.key === 'string' ? parsed.key : '', value: parsed.value === undefined ? '' : typeof parsed.value === 'string' ? parsed.value : JSON.stringify(parsed.value) };
  } catch {
    return { key: '', value: '' };
  }
}

/** 数値・真偽値・null に読める値はその型で比べる（metadata の値は JSON の型のまま入る） */
function metadataValue(raw: string): unknown {
  return /^(-?\d+(\.\d+)?|true|false|null)$/.test(raw.trim()) ? JSON.parse(raw.trim()) : raw;
}

const toInt = (v: string) => (v.trim() === '' ? NaN : Number(v));

export function StepForm({ mode, step, nextOrder, stepOrders, templates, tags, pending, onSubmit, onCancel, onUploadImage }: StepFormProps) {
  const [order, setOrder] = useState(String(step?.stepOrder ?? nextOrder));
  const [delay, setDelay] = useState(String(step?.delayMinutes ?? 0));
  const elapsed = step?.offsetMinutes ?? 0;
  const [days, setDays] = useState(String(step?.offsetDays ?? 0));
  const [hours, setHours] = useState(String(Math.floor(elapsed / 60)));
  const [minutes, setMinutes] = useState(String(elapsed % 60));
  const [time, setTime] = useState(step?.deliveryTime ?? '09:00');
  const [source, setSource] = useState(step?.templateId ? 'template' : 'direct');
  const [templateId, setTemplateId] = useState(step?.templateId ?? '');
  const [message, setMessage] = useState<MessageValue>(initialMessage(step));
  const [reachTag, setReachTag] = useState(step?.onReachTagId ?? '');
  const [conditionType, setConditionType] = useState(step?.conditionType ?? '');
  const [conditionTag, setConditionTag] = useState(step?.conditionType?.startsWith('tag') ? (step.conditionValue ?? '') : '');
  const meta = parseMetadata(step?.conditionType?.startsWith('metadata') ? step.conditionValue : null);
  const [metaKey, setMetaKey] = useState(meta.key);
  const [metaValue, setMetaValue] = useState(meta.value);
  const [jump, setJump] = useState(step?.nextStepOnFalse != null ? String(step.nextStepOnFalse) : '');
  const [errors, setErrors] = useState<Errors>({});

  const template = templates?.find((t) => t.id === templateId);
  const currentOrder = toInt(order);

  const submit = () => {
    const next: Errors = {};
    const data: Record<string, unknown> = { stepOrder: currentOrder };
    if (!Number.isInteger(currentOrder) || currentOrder < 1) next.stepOrder = 'ステップの番号は 1 以上の整数にしてください。';
    if (mode === 'relative') {
      const d = toInt(delay);
      if (!Number.isInteger(d) || d < 0 || d > 525_600) next.timing = '間隔は 0 分以上、525,600 分（365 日）以下の整数にしてください。';
      data.delayMinutes = d;
    } else if (mode === 'elapsed') {
      const d = toInt(days);
      const h = toInt(hours);
      const m = toInt(minutes);
      if (!Number.isInteger(d) || d < 0 || d > 365) next.timing = '日数は 0〜365 の整数にしてください。';
      else if (!Number.isInteger(h) || h < 0 || h > 23) next.timing = '時間は 0〜23 の整数にしてください。';
      else if (!Number.isInteger(m) || m < 0 || m > 59) next.timing = '分は 0〜59 の整数にしてください。';
      data.offsetDays = d;
      data.offsetMinutes = h * 60 + m;
    } else {
      const d = toInt(days);
      if (!Number.isInteger(d) || d < 0 || d > 365) next.timing = '日数は 0〜365 の整数にしてください。';
      else if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) next.timing = '配信する時刻を選んでください。';
      data.offsetDays = d;
      data.deliveryTime = time;
    }
    if (source === 'template') {
      if (!templateId) next.template = 'テンプレートを選んでください。';
      data.templateId = templateId;
    } else {
      const contentError = validateMessageContent(message.type, message.content);
      if (contentError) next.content = contentError;
      data.templateId = null;
      data.messageType = message.type;
      data.messageContent = message.content;
    }
    data.onReachTagId = reachTag || null;
    if (conditionType) {
      data.conditionType = conditionType;
      if (conditionType.startsWith('tag')) {
        if (!conditionTag) next.condition = '条件に使うタグを選んでください。';
        data.conditionValue = conditionTag;
      } else {
        if (!metaKey.trim()) next.condition = '属性の名前を入力してください。';
        data.conditionValue = JSON.stringify({ key: metaKey.trim(), value: metadataValue(metaValue) });
      }
      data.nextStepOnFalse = jump ? Number(jump) : null;
    } else {
      data.conditionType = '';
    }
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    onSubmit(data);
  };

  const tagOptions = (tags ?? []).map((t) => ({ value: t.id, label: t.name }));
  const title = step ? `ステップ ${step.stepOrder} の編集` : 'ステップの追加';

  return (
    <form
      className="lc-step-form lc-stack lc-stack--sm"
      aria-label={title}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <h3 className="lc-step-form__title">{title}</h3>
      <TextField label="ステップの番号" required type="number" inputMode="numeric" min={1} width={6} value={order} error={errors.stepOrder} onChange={(e) => setOrder(e.target.value)} hint="小さい番号から順に送ります。" />

      <Fieldset label="配信タイミング" required error={errors.timing} hint={mode === 'absolute_time' ? '定期実行は 5 分ごとのため、最大 5 分遅れて届きます。' : undefined}>
        {mode === 'relative' && (
          <TextField label="前のステップからの間隔（分）" type="number" inputMode="numeric" min={0} width={8} value={delay} onChange={(e) => setDelay(e.target.value)} hint="0 なら前のステップのすぐあと。1日は 1440 分。" />
        )}
        {mode === 'elapsed' && (
          <div className="lc-cluster">
            <TextField label="日" type="number" inputMode="numeric" min={0} max={365} width={4} value={days} onChange={(e) => setDays(e.target.value)} />
            <TextField label="時間" type="number" inputMode="numeric" min={0} max={23} width={3} value={hours} onChange={(e) => setHours(e.target.value)} />
            <TextField label="分" type="number" inputMode="numeric" min={0} max={59} width={3} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
            <p className="lc-step-form__suffix">登録してからの経過</p>
          </div>
        )}
        {mode === 'absolute_time' && (
          <div className="lc-cluster">
            <TextField label="登録日から何日後" type="number" inputMode="numeric" min={0} max={365} width={4} value={days} onChange={(e) => setDays(e.target.value)} hint="0 は登録した日" />
            <TextField label="時刻" type="time" step={300} value={time} onChange={(e) => setTime(e.target.value)} />
          </div>
        )}
      </Fieldset>

      <RadioGroup
        label="本文の指定方法"
        name={`source-${step?.id ?? 'new'}`}
        inline
        value={source}
        onChange={setSource}
        options={[
          { value: 'direct', label: '直接入力' },
          { value: 'template', label: 'テンプレート', disabled: !templates || templates.length === 0 },
        ]}
        hint={templates === null ? 'テンプレートを読み込めなかったため、直接入力だけを使えます。' : templates.length === 0 ? 'テンプレートがまだありません。' : undefined}
      />

      {source === 'template' ? (
        <div className="lc-stack lc-stack--sm">
          <Select
            label="テンプレート"
            required
            placeholder="選んでください"
            value={templateId}
            error={errors.template}
            onChange={(e) => setTemplateId(e.target.value)}
            options={(templates ?? []).map((t) => ({ value: t.id, label: t.name }))}
            hint="送るときのテンプレートの内容を使います。テンプレートを直すと、このステップにも反映されます。"
          />
          {template && <MessagePreview type={template.messageType} content={template.messageContent} label="テンプレートの内容" />}
        </div>
      ) : (
        <div className="lc-delivery-split">
          <MessageEditor
            name={`type-${step?.id ?? 'new'}`}
            value={message}
            onChange={setMessage}
            types={['text', 'image', 'flex', 'carousel']}
            error={errors.content}
            onUploadImage={onUploadImage}
            textHint="{{name}} で友だちの表示名を差し込めます。"
          />
          <MessagePreview type={message.type} content={message.content} />
        </div>
      )}

      <Select
        label="このステップが届いたら付けるタグ"
        placeholder="付けない"
        value={reachTag}
        onChange={(e) => setReachTag(e.target.value)}
        options={tagOptions}
        hint={tags === null ? 'タグを読み込めませんでした。' : undefined}
      />

      <Fieldset label="条件分岐" hint="条件に合う友だちにだけ、このステップを送ります。" error={errors.condition}>
        <Select
          label="送る条件"
          placeholder="条件なし（全員に送る）"
          value={conditionType}
          onChange={(e) => setConditionType(e.target.value)}
          options={Object.entries(CONDITION_LABEL).map(([value, label]) => ({ value, label }))}
        />
        {conditionType.startsWith('tag') && (
          <Select label="条件のタグ" required placeholder="選んでください" value={conditionTag} onChange={(e) => setConditionTag(e.target.value)} options={tagOptions} />
        )}
        {conditionType.startsWith('metadata') && (
          <div className="lc-cluster">
            <TextField label="属性の名前" required value={metaKey} onChange={(e) => setMetaKey(e.target.value)} hint="例：plan" />
            <TextField label="比べる値" value={metaValue} onChange={(e) => setMetaValue(e.target.value)} hint="数字と true・false はその型で比べます。" />
          </div>
        )}
        {conditionType && (
          <Select
            label="条件に合わないとき"
            placeholder="このステップを飛ばして次へ進む"
            value={jump}
            onChange={(e) => setJump(e.target.value)}
            options={stepOrders.filter((o) => o !== currentOrder).map((o) => ({ value: String(o), label: `ステップ ${o} へ進む` }))}
          />
        )}
      </Fieldset>

      <div className="lc-delivery-actions">
        <Button type="submit" loading={pending}>
          {step ? 'ステップを保存' : 'ステップを追加'}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          キャンセル
        </Button>
      </div>
    </form>
  );
}
