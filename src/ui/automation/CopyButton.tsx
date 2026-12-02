import { useEffect, useRef, useState } from 'react';
import { Button } from '../Button';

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

export interface CopyButtonProps {
  value: string;
  children: string;
  'aria-label'?: string;
}

export function CopyButton({ value, children, 'aria-label': ariaLabel }: CopyButtonProps) {
  const [status, setStatus] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  return (
    <span className="lc-wh-copy">
      <Button
        variant="tertiary"
        size="sm"
        aria-label={ariaLabel}
        onClick={async () => {
          setStatus((await copyText(value)) ? 'コピーしました' : 'コピーできませんでした。手でコピーしてください');
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => setStatus(''), 3000);
        }}
      >
        {children}
      </Button>
      <span className="lc-wh-copy__status" role="status" aria-live="polite">
        {status}
      </span>
    </span>
  );
}
