// 「CC に依頼」。画面ごとの Claude Code 向けの依頼文の見本を、ダイアログで開いてコピーする。
// 本文や送信ボタンに重ならないよう、見出しの操作の並びに置く。
import { useState } from 'react';
import { Button } from '../Button';
import { Dialog } from '../Dialog';
import { CopyField } from './CopyField';

export interface PromptTemplate {
  title: string;
  prompt: string;
}

export interface PromptTemplatesProps {
  prompts: PromptTemplate[];
}

export function PromptTemplates({ prompts }: PromptTemplatesProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="tertiary" onClick={() => setOpen(true)}>
        Claude Code に依頼
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Claude Code のプロンプトテンプレート"
        description="Claude Code にプロンプトを貼り付けて使用してください。"
        size="lg"
        actions={
          <Button variant="secondary" onClick={() => setOpen(false)}>
            閉じる
          </Button>
        }
      >
        <div className="lc-an-list">
          {prompts.map((p) => (
            <details key={p.title} className="lc-an-details">
              <summary className="lc-an-details__summary">{p.title}</summary>
              <div className="lc-stack lc-stack--sm">
                <pre className="lc-an-prompt">{p.prompt}</pre>
                <CopyField label={`「${p.title}」のプロンプト`} value={p.prompt} hideLabel mono={false} />
              </div>
            </details>
          ))}
        </div>
      </Dialog>
    </>
  );
}
