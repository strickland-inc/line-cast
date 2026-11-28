// 表の行に置く「コピー」。欄を出さずにボタンだけ置き、結果は文字で知らせる。
import { useEffect, useRef, useState } from 'react';
import { Button } from '../Button';
import { VisuallyHidden } from '../VisuallyHidden';

async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 下の方法で試す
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

export interface CopyUrlButtonProps {
  url: string;
  /** ボタンの後ろに読み上げだけで足す補足（「春の LP の URL」） */
  label: string;
}

export function CopyUrlButton({ url, label }: CopyUrlButtonProps) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const onCopy = async () => {
    const done = await writeClipboard(url);
    setStatus(done ? 'copied' : 'failed');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setStatus('idle'), 2000);
  };
  return (
    <span className="lc-an-nowrap">
      <Button variant="secondary" size="sm" onClick={onCopy}>
        {status === 'copied' ? 'コピー済' : status === 'failed' ? 'コピー失敗' : 'コピー'}
        <VisuallyHidden>（{label}）</VisuallyHidden>
      </Button>
      <span className="lc-visually-hidden" role="status">
        {status === 'copied' ? 'コピーしました' : status === 'failed' ? 'コピーできませんでした' : ''}
      </span>
    </span>
  );
}
