import {
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { cx, idList } from './cx';
import { Icon } from './Icon';

export interface FieldControlProps {
  id: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
  'aria-required'?: true;
}

interface FieldTextProps {
  label: ReactNode;
  required?: boolean;
  hint?: ReactNode;
  error?: ReactNode;
}

export interface FormFieldProps extends FieldTextProps {
  id?: string;
  className?: string;
  children: (control: FieldControlProps) => ReactNode;
}

function RequiredMark({ required }: { required?: boolean }) {
  if (!required) return null;
  return <span className="lc-field__required">必須</span>;
}

function ErrorText({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p className="lc-field__error" id={id}>
      <Icon name="error" size={20} className="lc-field__error-icon" />
      <span>{children}</span>
    </p>
  );
}

export function FormField({ id, label, required, hint, error, className, children }: FormFieldProps) {
  const autoId = useId();
  const controlId = id ?? `f${autoId}`;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  const control: FieldControlProps = {
    id: controlId,
    'aria-describedby': idList(hintId, errorId),
    ...(error ? { 'aria-invalid': true as const } : {}),
    ...(required ? { 'aria-required': true as const } : {}),
  };
  return (
    <div className={cx('lc-field', error && 'lc-field--invalid', className)}>
      <label className="lc-field__label" htmlFor={controlId}>
        {label}
        <RequiredMark required={required} />
      </label>
      {hint && (
        <p className="lc-field__hint" id={hintId}>
          {hint}
        </p>
      )}
      <div className="lc-field__control">{children(control)}</div>
      {error && errorId && <ErrorText id={errorId}>{error}</ErrorText>}
    </div>
  );
}

export type ControlSize = 'sm' | 'md' | 'lg';

export interface TextFieldProps
  extends FieldTextProps, Omit<InputHTMLAttributes<HTMLInputElement>, 'size' | 'required'> {
  size?: ControlSize;
  width?: 'full' | number;
}

export function TextField({
  label,
  required,
  hint,
  error,
  id,
  size = 'md',
  width = 'full',
  className,
  type = 'text',
  style,
  ...rest
}: TextFieldProps) {
  const inline = width === 'full' ? undefined : { inlineSize: `${width + 4}ch` };
  return (
    <FormField id={id} label={label} required={required} hint={hint} error={error} className={className}>
      {(control) => (
        <input
          {...rest}
          {...control}
          type={type}
          className={cx('lc-input', `lc-input--${size}`)}
          style={{ ...inline, ...style }}
        />
      )}
    </FormField>
  );
}

export interface TextareaProps extends FieldTextProps, Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'required'> {}

export function Textarea({ label, required, hint, error, id, className, rows = 4, ...rest }: TextareaProps) {
  return (
    <FormField id={id} label={label} required={required} hint={hint} error={error} className={className}>
      {(control) => <textarea {...rest} {...control} rows={rows} className="lc-textarea" />}
    </FormField>
  );
}

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps
  extends FieldTextProps, Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size' | 'required'> {
  options: SelectOption[];
  placeholder?: string;
  size?: ControlSize;
}

export function Select({
  label,
  required,
  hint,
  error,
  id,
  className,
  options,
  placeholder,
  size = 'md',
  ...rest
}: SelectProps) {
  return (
    <FormField id={id} label={label} required={required} hint={hint} error={error} className={className}>
      {(control) => (
        <span className={cx('lc-select', `lc-select--${size}`)}>
          <select {...rest} {...control} className="lc-select__control">
            {placeholder !== undefined && <option value="">{placeholder}</option>}
            {options.map((o) => (
              <option key={o.value} value={o.value} disabled={o.disabled}>
                {o.label}
              </option>
            ))}
          </select>
          <Icon name="chevron-down" size={20} className="lc-select__icon" />
        </span>
      )}
    </FormField>
  );
}

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
}

export function Checkbox({ label, hint, error, id, className, ...rest }: CheckboxProps) {
  const autoId = useId();
  const controlId = id ?? `c${autoId}`;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  return (
    <div className={cx('lc-check', className)}>
      <span className="lc-check__row">
        <input
          {...rest}
          id={controlId}
          type="checkbox"
          className="lc-check__input"
          aria-describedby={idList(hintId, errorId)}
          aria-invalid={error ? true : undefined}
        />
        <label className="lc-check__label" htmlFor={controlId}>
          {label}
        </label>
      </span>
      {hint && (
        <p className="lc-field__hint lc-check__hint" id={hintId}>
          {hint}
        </p>
      )}
      {error && errorId && <ErrorText id={errorId}>{error}</ErrorText>}
    </div>
  );
}

export interface FieldsetProps extends FieldTextProps {
  children: ReactNode;
  className?: string;
  inline?: boolean;
  role?: 'radiogroup' | 'group';
}

export function Fieldset({ label, required, hint, error, children, className, inline, role }: FieldsetProps) {
  const autoId = useId();
  const hintId = hint ? `g${autoId}-hint` : undefined;
  const errorId = error ? `g${autoId}-error` : undefined;
  return (
    <fieldset
      className={cx('lc-fieldset', error && 'lc-field--invalid', className)}
      aria-describedby={idList(hintId, errorId)}
      role={role}
      aria-required={role === 'radiogroup' && required ? true : undefined}
      aria-invalid={role === 'radiogroup' && error ? true : undefined}
    >
      <legend className="lc-field__label lc-fieldset__legend">
        {label}
        <RequiredMark required={required} />
      </legend>
      {hint && (
        <p className="lc-field__hint" id={hintId}>
          {hint}
        </p>
      )}
      <div className={cx('lc-fieldset__body', inline && 'lc-fieldset__body--inline')}>{children}</div>
      {error && errorId && <ErrorText id={errorId}>{error}</ErrorText>}
    </fieldset>
  );
}

export interface RadioOption {
  value: string;
  label: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}

export interface RadioGroupProps extends FieldTextProps {
  name: string;
  options: RadioOption[];
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  inline?: boolean;
  className?: string;
}

export function RadioGroup({
  label,
  required,
  hint,
  error,
  name,
  options,
  value,
  defaultValue,
  onChange,
  inline,
  className,
}: RadioGroupProps) {
  const autoId = useId();
  return (
    <Fieldset
      label={label}
      required={required}
      hint={hint}
      error={error}
      inline={inline}
      className={className}
      role="radiogroup"
    >
      {options.map((o, i) => {
        const optionId = `r${autoId}-${i}`;
        const optionHintId = o.hint ? `${optionId}-hint` : undefined;
        const controlled = value !== undefined;
        return (
          <div className="lc-check" key={o.value}>
            <span className="lc-check__row">
              <input
                type="radio"
                className="lc-radio__input"
                id={optionId}
                name={name}
                value={o.value}
                disabled={o.disabled}
                aria-describedby={optionHintId}
                {...(controlled
                  ? { checked: value === o.value, onChange: () => onChange?.(o.value) }
                  : { defaultChecked: defaultValue === o.value, onChange: () => onChange?.(o.value) })}
              />
              <label className="lc-check__label" htmlFor={optionId}>
                {o.label}
              </label>
            </span>
            {o.hint && (
              <p className="lc-field__hint lc-check__hint" id={optionHintId}>
                {o.hint}
              </p>
            )}
          </div>
        );
      })}
    </Fieldset>
  );
}

export interface SwitchProps {
  label: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  onText?: string;
  offText?: string;
  id?: string;
}

export function Switch({ label, checked, onChange, disabled, onText = 'オン', offText = 'オフ', id }: SwitchProps) {
  const autoId = useId();
  const labelId = `s${autoId}-label`;
  return (
    <span className="lc-switch">
      <span className="lc-switch__label" id={labelId}>
        {label}
      </span>
      <button
        type="button"
        role="switch"
        id={id}
        className="lc-switch__button"
        aria-checked={checked}
        aria-labelledby={labelId}
        disabled={disabled}
        onClick={() => onChange(!checked)}
      >
        <span className="lc-switch__track" aria-hidden="true">
          <span className="lc-switch__thumb" />
        </span>
        <span className="lc-switch__state" aria-hidden="true">
          {checked ? onText : offText}
        </span>
      </button>
    </span>
  );
}
