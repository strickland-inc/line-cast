// CTA から開く埋め込みフォームの最小の項目描画。フォームの本体の画面（form/）とは別に持つ。
import { useRef, useState, type FormEvent } from 'react';
import { Button, Checkbox, Fieldset, Notification, RadioGroup, Select, Textarea, TextField } from '../../index';
import { LiffApiError } from '../api';
import * as api from './api';
import { buildMeetingDateOptions, hasValue, layoutFields, missingRequired, requiredProgress, todayInJst } from './helpers';
import type { FormDef, FormFieldDef, FormValue, FunnelEventType } from './types';
import type { LiffPageContext } from '../session';

export interface EmbeddedFormProps {
  ctx: LiffPageContext;
  def: FormDef;
  onFunnel: (eventType: FunnelEventType, fieldName?: string) => void;
  onSubmitted: (def: FormDef) => void;
}

export function EmbeddedForm({ ctx, def, onFunnel, onSubmitted }: EmbeddedFormProps) {
  const [values, setValues] = useState<Record<string, FormValue>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const started = useRef(false);
  const completed = useRef(new Set<string>());
  const formRef = useRef<HTMLFormElement>(null);
  const dateOptions = buildMeetingDateOptions(todayInJst(Date.now()));
  const progress = requiredProgress(def.fields, values);

  const change = (name: string, value: FormValue) => {
    if (!started.current) {
      started.current = true;
      onFunnel('form_start');
    }
    setErrors((prev) => {
      if (!(name in prev)) return prev;
      const { [name]: _removed, ...rest } = prev;
      return rest;
    });
    setSubmitError(null);
    setValues((prev) => ({ ...prev, [name]: value }));
  };
  const complete = (name: string, value: FormValue) => {
    if (!hasValue(value) || completed.current.has(name)) return;
    completed.current.add(name);
    onFunnel('field_complete', name);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    const missing = missingRequired(def.fields, values);
    if (Object.keys(missing).length > 0) {
      setErrors(missing);
      const first = Object.keys(missing)[0]!;
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus());
      return;
    }
    onFunnel('submit_attempt');
    setSubmitting(true);
    setSubmitError(null);
    try {
      await api.submitForm(ctx, def.id, values);
      onFunnel('submit_success');
      onSubmitted(def);
    } catch (err) {
      onFunnel('submit_error');
      setSubmitError(err instanceof LiffApiError && err.status > 0 && err.message ? err.message : '送信に失敗しました。通信の状態を確かめて、もう一度お試しください。');
      setSubmitting(false);
    }
  };

  const str = (name: string) => (typeof values[name] === 'string' ? (values[name] as string) : '');

  const renderField = (f: FormFieldDef) => {
    const error = errors[f.name];
    const options = f.options ?? [];
    switch (f.type) {
      case 'textarea':
        return (
          <Textarea key={f.name} name={f.name} label={f.label} required={f.required} placeholder={f.placeholder} rows={3} error={error}
            value={str(f.name)} onChange={(e) => change(f.name, e.target.value)} onBlur={(e) => complete(f.name, e.target.value)} />
        );
      case 'select':
        return (
          <Select key={f.name} name={f.name} label={f.label} required={f.required} error={error} placeholder="選択してください"
            options={options.map((o) => ({ value: o, label: o }))} value={str(f.name)}
            onChange={(e) => { change(f.name, e.target.value); complete(f.name, e.target.value); }} />
        );
      case 'radio':
        return (
          <RadioGroup key={f.name} name={f.name} label={f.label} required={f.required} error={error}
            options={options.map((o) => ({ value: o, label: o }))} value={str(f.name)}
            onChange={(v) => { change(f.name, v); complete(f.name, v); }} />
        );
      case 'checkbox': {
        const current = Array.isArray(values[f.name]) ? (values[f.name] as string[]) : [];
        return (
          <Fieldset key={f.name} label={f.label} required={f.required} error={error}>
            {options.map((o) => (
              <Checkbox key={o} name={f.name} label={o} checked={current.includes(o)}
                onChange={(e) => {
                  const next = e.target.checked ? [...current, o] : current.filter((x) => x !== o);
                  change(f.name, next);
                  complete(f.name, next);
                }} />
            ))}
          </Fieldset>
        );
      }
      default:
        return (
          <TextField key={f.name} name={f.name} type={f.type} label={f.label} required={f.required} placeholder={f.placeholder} error={error}
            value={str(f.name)} onChange={(e) => change(f.name, e.target.value)} onBlur={(e) => complete(f.name, e.target.value)} />
        );
    }
  };

  return (
    <form ref={formRef} className="lc-wb-form" onSubmit={submit} noValidate>
      {def.description && <p className="lc-wb-form__lead">{def.description}</p>}
      {layoutFields(def.fields).map((item) => {
        if (item.kind === 'single') return renderField(item.field);
        const { date, time, order } = item;
        return (
          <Fieldset key={date.name} label={`第${order}希望`} required={date.required || time.required} error={errors[date.name] ?? errors[time.name]}>
            <Select name={date.name} label="日付" placeholder="日付を選択" options={dateOptions} value={str(date.name)}
              onChange={(e) => { change(date.name, e.target.value); complete(date.name, e.target.value); }} />
            <Select name={time.name} label="開始時刻" placeholder="選択" options={(time.options ?? []).map((o) => ({ value: o, label: o }))} value={str(time.name)}
              onChange={(e) => { change(time.name, e.target.value); complete(time.name, e.target.value); }} />
          </Fieldset>
        );
      })}
      {submitError && <Notification type="error" title="送信できませんでした" headingLevel={3}>{submitError}</Notification>}
      <p className="lc-wb-form__progress" aria-live="polite">
        {progress.total === 0 ? '' : progress.remaining === 0 ? `${progress.total}項目の回答が完了しました` : `入力完了 ${progress.done}/${progress.total}`}
      </p>
      <Button type="submit" fullWidth loading={submitting} loadingText="送信中">
        回答を送信して相談日時を選ぶ
      </Button>
      <p className="lc-wb-form__note">送信後、空いている枠から相談の日時を選べます。</p>
    </form>
  );
}
