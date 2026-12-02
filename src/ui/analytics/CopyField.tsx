import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '../Button';
import { FormField } from '../form';

export interface CopyFieldProps {
  label: string;
  value: string;
  hint?: string;
  hideLabel?: boolean;
  mono?: boolean;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'absolute';
    area.style.left = '-9999px';
    document.body.appendChild(area);
    area.select();
    const done = document.execCommand('copy');
    area.remove();
    return done;
  } catch {
    return false;
  }
}

export function CopyField({ label, value, hint, hideLabel, mono = true }: CopyFieldProps) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusId = `cp${useId()}`;
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const onCopy = async () => {
    const done = await copyText(value);
    setStatus(done ? 'copied' : 'failed');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setStatus('idle'), 2000);
  };

  return (
    <FormField label={label} hint={hint} className={hideLabel ? 'lc-an-copy lc-an-copy--bare' : 'lc-an-copy'}>
      {(control) => (
        <div className="lc-an-copy__row">
          <input
            {...control}
            aria-describedby={[control['aria-describedby'], statusId].filter(Boolean).join(' ')}
            className={mono ? 'lc-input lc-input--sm lc-an-copy__input lc-an-mono' : 'lc-input lc-input--sm lc-an-copy__input'}
            value={value}
            readOnly
            onFocus={(e) => e.currentTarget.select()}
          />
          <Button variant="secondary" size="sm" onClick={onCopy}>
            コピー
          </Button>
          <span id={statusId} className="lc-an-copy__status" role="status" aria-live="polite">
            {status === 'copied' ? 'コピーしました' : status === 'failed' ? 'コピーできませんでした。欄を選んで手でコピーしてください' : ''}
          </span>
        </div>
      )}
    </FormField>
  );
}
