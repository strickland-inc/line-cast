import { useId, useRef, useState } from 'react';
import { Button } from '../Button';
import { cx } from '../cx';

async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

export interface CopyButtonProps {
  value: string;
  /** Button text, e.g. 「専用URLをコピー」. Include what is copied so the name is unique in a table. */
  children: string;
  /** Extra context for screen readers when the visible text repeats per row (e.g. the row's name). */
  'aria-label'?: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
}

/**
 * A button that copies a value. The result is announced in a polite live region next to it.
 * When the clipboard is not available, the value is shown in the status so it can be copied by hand.
 */
export function CopyButton({ value, children, disabled, size = 'sm', ...rest }: CopyButtonProps) {
  const [status, setStatus] = useState('');
  return (
    <span className="lc-copy-button">
      <Button
        variant="tertiary"
        size={size}
        disabled={disabled}
        aria-label={rest['aria-label']}
        onClick={async () => {
          setStatus((await copyText(value)) ? 'コピーしました' : `コピーできませんでした。手動でコピーしてください: ${value}`);
          window.setTimeout(() => setStatus(''), 3000);
        }}
      >
        {children}
      </Button>
      <span className="lc-copy__status" role="status" aria-live="polite">
        {status}
      </span>
    </span>
  );
}

export interface CopyFieldProps {
  /** Visible label of the read-only field. */
  label: string;
  value: string;
  hint?: string;
  /** Label of the copy button. Defaults to 「コピー」. */
  buttonLabel?: string;
  className?: string;
}

/**
 * A read-only text field with a copy button. The result (「コピーしました」 or
 * 「選択しました。手動でコピーしてください」) is announced in a polite live region.
 * When the clipboard API is not available the text is selected instead.
 */
export function CopyField({ label, value, hint, buttonLabel = 'コピー', className }: CopyFieldProps) {
  const id = `copy${useId()}`;
  const input = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState('');

  const copy = async () => {
    if (await copyText(value)) {
      setStatus('コピーしました');
    } else {
      input.current?.focus();
      input.current?.select();
      setStatus('選択しました。手動でコピーしてください');
    }
    window.setTimeout(() => setStatus(''), 3000);
  };

  return (
    <div className={cx('lc-field', 'lc-copy', className)}>
      <label className="lc-field__label" htmlFor={id}>
        {label}
      </label>
      {hint && (
        <p className="lc-field__hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      <div className="lc-copy__row">
        <input
          ref={input}
          id={id}
          className="lc-input lc-input--md lc-copy__input"
          readOnly
          value={value}
          aria-describedby={hint ? `${id}-hint` : undefined}
          onFocus={(e) => e.currentTarget.select()}
        />
        <Button variant="secondary" onClick={copy} aria-describedby={id}>
          {buttonLabel}
        </Button>
      </div>
      <p className="lc-copy__status" role="status" aria-live="polite">
        {status}
      </p>
    </div>
  );
}
