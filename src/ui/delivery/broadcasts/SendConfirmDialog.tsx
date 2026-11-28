// 本送信の確認。対象人数と送信元を見せ、送信ボタンは3秒のカウントダウンが終わるまで押せない。
import { useEffect, useState } from 'react';
import { Button } from '../../Button';
import { Dialog } from '../../Dialog';
import { formatNumber } from '../format';

export interface SendConfirmDialogProps {
  open: boolean;
  title: string;
  count: number | null;
  /** 送信元のアカウント名。重複除外ならアカウント別の送信数 */
  accounts: Array<{ name: string; sendCount?: number }>;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  /** 待つ秒数。既定は3 */
  countdownSeconds?: number;
}

export function SendConfirmDialog({ open, title, count, accounts, pending, onCancel, onConfirm, countdownSeconds = 3 }: SendConfirmDialogProps) {
  const [left, setLeft] = useState(countdownSeconds);
  useEffect(() => {
    if (!open) return;
    setLeft(countdownSeconds);
    const timer = setInterval(() => setLeft((n) => (n > 0 ? n - 1 : 0)), 1000);
    return () => clearInterval(timer);
  }, [open, countdownSeconds]);

  return (
    <Dialog
      open={open}
      onClose={onCancel}
      role="alertdialog"
      size="md"
      title="この配信を送信しますか？"
      actions={
        <>
          <Button variant="secondary" onClick={onCancel}>
            キャンセル
          </Button>
          <Button onClick={onConfirm} loading={pending} disabled={left > 0}>
            {left > 0 ? `送信する（あと ${left} 秒）` : '送信する'}
          </Button>
        </>
      }
    >
      <dl className="lc-delivery-meta">
        <dt>配信タイトル</dt>
        <dd>{title}</dd>
        <dt>対象人数</dt>
        <dd>{count === null ? '数えられませんでした' : `${formatNumber(count)} 人`}</dd>
        <dt>送信元</dt>
        <dd>
          {accounts.length === 0
            ? '—'
            : accounts.map((a) => (
                <span key={a.name} className="lc-broadcast-account">
                  {a.name}
                  {a.sendCount !== undefined && `（${formatNumber(a.sendCount)} 人）`}
                </span>
              ))}
        </dd>
      </dl>
      <p>送信すると取り消せません。内容と人数を確かめてください。</p>
      <p className="lc-visually-hidden" role="status">
        {left > 0 ? `送信できるまで あと ${left} 秒` : '送信できます'}
      </p>
    </Dialog>
  );
}
