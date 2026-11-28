import { useRef, useState } from 'react';
import { Button } from '../../Button';
import { Dialog } from '../../Dialog';
import { Notification } from '../../feedback';
import { callAccountsAction } from './useAccountsAction';

export interface ReorderItem {
  id: string;
  name: string;
}

/**
 * アカウントの並び替え。行ごとの「上へ」「下へ」で動かす（キーボードだけで操作できる）。
 * 動かした行のボタンにフォーカスを残し、新しい位置を読み上げる。保存でサイドバーの順にも反映する。
 */
export function ReorderDialog({ items, onClose }: { items: ReorderItem[]; onClose: () => void }) {
  const [order, setOrder] = useState(items);
  const [announce, setAnnounce] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());

  const move = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= order.length) return;
    const next = [...order];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item!);
    setOrder(next);
    setAnnounce(`${item!.name}を${target + 1}番目に動かしました`);
    // 端に着いてボタンが消えるときは、反対向きのボタンへ
    const atEdge = target === 0 || target === next.length - 1;
    const key = `${item!.id}:${atEdge ? (target === 0 ? 'down' : 'up') : delta < 0 ? 'up' : 'down'}`;
    window.requestAnimationFrame(() => buttons.current.get(key)?.focus());
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    const outcome = await callAccountsAction('order', { ids: order.map((i) => i.id) });
    setSaving(false);
    if (!outcome.ok) setError(outcome.error ?? '並び順を保存できませんでした');
    else onClose();
  };

  const ref = (key: string) => (el: HTMLButtonElement | null) => {
    if (el) buttons.current.set(key, el);
    else buttons.current.delete(key);
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="アカウントを並び替え"
      description="「上へ」「下へ」で順番を変えて、保存してください。サイドバーの順にも反映されます。"
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            キャンセル
          </Button>
          <Button onClick={save} loading={saving}>
            並び順を保存
          </Button>
        </>
      }
    >
      {error && (
        <Notification type="error" title="保存できませんでした" headingLevel={3}>
          <p>{error}</p>
        </Notification>
      )}
      <ol className="lc-account-reorder">
        {order.map((item, index) => (
          <li key={item.id} className="lc-account-reorder__item">
            <span className="lc-account-reorder__name">
              {index + 1}. {item.name}
            </span>
            <span className="lc-cluster lc-cluster--sm">
              {index > 0 && (
                <Button ref={ref(`${item.id}:up`)} variant="tertiary" size="sm" aria-label={`${item.name}を上へ`} onClick={() => move(index, -1)}>
                  上へ
                </Button>
              )}
              {index < order.length - 1 && (
                <Button ref={ref(`${item.id}:down`)} variant="tertiary" size="sm" aria-label={`${item.name}を下へ`} onClick={() => move(index, 1)}>
                  下へ
                </Button>
              )}
            </span>
          </li>
        ))}
      </ol>
      <p className="lc-visually-hidden" role="status" aria-live="polite">
        {announce}
      </p>
    </Dialog>
  );
}
