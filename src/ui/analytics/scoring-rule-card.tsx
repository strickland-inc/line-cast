// /admin/scoring のマイル付与ルールのカード。owner・admin は有効・無効と付与マイルをその場で変えられる。
// staff には同じ内容を文字で見せる（変える部品を出さない。サーバーも拒む）。
import { useEffect, useState, type KeyboardEvent } from 'react';
import { StatusBadge, Switch, TextField, VisuallyHidden } from '../index';
import { useServerAction } from './useServerAction';
import { mileageEventLabel, ruleLimitText } from './scoring-labels';

export interface MileageRuleView {
  id: string;
  name: string;
  eventType: string;
  amount: number;
  isActive: boolean;
  conditions: Record<string, unknown>;
}

export interface RuleCardProps {
  rule: MileageRuleView;
  canManage: boolean;
  /** 保存の結果を画面の上部で知らせる */
  onSaved?: (message: string) => void;
}

export function RuleCard({ rule, canManage, onSaved }: RuleCardProps) {
  const save = useServerAction();
  const [amount, setAmount] = useState(String(rule.amount));
  const [localError, setLocalError] = useState<string | null>(null);

  // 保存のあと loader が新しい値を返したら、入力欄をそれに合わせる
  useEffect(() => setAmount(String(rule.amount)), [rule.amount]);

  const saveAmount = async () => {
    if (save.pending) return;
    const n = Number(amount.trim());
    if (amount.trim() === '' || !Number.isInteger(n) || n < 1) {
      setLocalError('付与マイルは1以上の整数で入力してください。');
      return;
    }
    setLocalError(null);
    if (n === rule.amount) return;
    if (await save.run('/admin/scoring?updateRule', { id: rule.id, amount: n })) {
      onSaved?.(`「${rule.name}」の付与マイルを ${n} mile にしました。`);
    }
  };

  const toggle = async (checked: boolean) => {
    if (await save.run('/admin/scoring?updateRule', { id: rule.id, isActive: checked })) {
      onSaved?.(`「${rule.name}」を${checked ? '有効' : '無効'}にしました。`);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void saveAmount();
    }
  };

  const error = localError ?? save.fieldErrors.amount ?? save.error ?? undefined;

  return (
    <li className={rule.isActive ? 'lc-an-rule' : 'lc-an-rule lc-an-rule--inactive'}>
      <div className="lc-an-rule__head">
        <StatusBadge tone="info" icon="dot">
          {mileageEventLabel(rule.eventType)}
        </StatusBadge>
        <h3 className="lc-an-rule__name">{rule.name}</h3>
      </div>
      {canManage ? (
        <>
          <Switch
            label={
              <>
                付与<VisuallyHidden>（{rule.name}）</VisuallyHidden>
              </>
            }
            checked={rule.isActive}
            onChange={(checked) => void toggle(checked)}
            disabled={save.pending}
            onText="有効"
            offText="無効"
          />
          <TextField
            label={
              <>
                付与マイル（mile）<VisuallyHidden>：{rule.name}</VisuallyHidden>
              </>
            }
            inputMode="numeric"
            size="sm"
            width={8}
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              setLocalError(null);
            }}
            onBlur={() => void saveAmount()}
            onKeyDown={onKeyDown}
            disabled={save.pending}
            hint="入力欄を離れるか Enter で保存します。"
            error={error}
          />
        </>
      ) : (
        <dl className="lc-an-rule__values">
          <div>
            <dt>状態</dt>
            <dd>
              <StatusBadge tone={rule.isActive ? 'success' : 'neutral'}>{rule.isActive ? '有効' : '無効'}</StatusBadge>
            </dd>
          </div>
          <div>
            <dt>付与マイル</dt>
            <dd className="lc-an-num">{rule.amount} mile</dd>
          </div>
        </dl>
      )}
      <p className="lc-an-rule__limit lc-text-muted">上限：{ruleLimitText(rule.conditions)}</p>
    </li>
  );
}
