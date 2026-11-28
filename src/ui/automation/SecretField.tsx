// シークレットの入力欄。既定は伏せ字で、「表示する」で見えるようにする。「自動生成」は 24 バイトの乱数（base64url）を入れ、
// 入れた値が見えるよう表示に切り替える。誤りは欄の下に文で出し、aria-describedby で結ぶ。
import { useState, type ReactNode } from 'react';
import { Button } from '../Button';
import { FormField } from '../form';
import { generateSecret, SECRET_MIN_LENGTH } from './secret';

export interface SecretFieldProps {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  error?: ReactNode;
  hint?: ReactNode;
}

export function SecretField({
  label = 'シークレット',
  value,
  onChange,
  error,
  hint = `${SECRET_MIN_LENGTH}文字以上。受け取った内容の署名を確かめるのに使います。`,
}: SecretFieldProps) {
  const [shown, setShown] = useState(false);
  return (
    <FormField label={label} required hint={hint} error={error} className="lc-wh-secret">
      {(control) => (
        <div className="lc-wh-secret__row">
          <input
            {...control}
            type={shown ? 'text' : 'password'}
            className="lc-input lc-input--md lc-wh-mono"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            data-1p-ignore
          />
          <Button variant="secondary" aria-pressed={shown} onClick={() => setShown((v) => !v)}>
            {shown ? '隠す' : '表示する'}
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              onChange(generateSecret());
              setShown(true);
            }}
          >
            自動生成
          </Button>
        </div>
      )}
    </FormField>
  );
}
