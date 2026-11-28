// CTA のフォームを出すシート。動画は後ろで再生し続ける。Dialog が焦点の閉じ込めと Esc を受け持つ。
import { Button, Dialog, LoadingState } from '../../index';
import type { LiffPageContext } from '../session';
import { Consultation } from './Consultation';
import { EmbeddedForm } from './EmbeddedForm';
import { firstUrl } from './helpers';
import type { FormDef, FunnelEventType, SheetState } from './types';

export interface CtaSheetProps {
  ctx: LiffPageContext;
  slug: string;
  sheet: SheetState | null;
  onFunnel: (eventType: FunnelEventType, fieldName?: string) => void;
  onClose: () => void;
  onSubmitted: (def: FormDef) => void;
}

function titleOf(sheet: SheetState | null): string {
  if (!sheet) return 'フォーム';
  if (sheet.phase === 'form') return sheet.def.name;
  if (sheet.phase === 'done') return '個別相談の日時を選ぶ';
  if (sheet.phase === 'error') return 'フォームを開けませんでした';
  return 'フォームを読み込み中';
}

export function CtaSheet({ ctx, slug, sheet, onFunnel, onClose, onSubmitted }: CtaSheetProps) {
  return (
    <Dialog open={sheet !== null} onClose={onClose} title={titleOf(sheet)} className="lc-wb-sheet">
      {sheet?.phase === 'loading' && <LoadingState label="フォームを読み込み中" />}
      {sheet?.phase === 'error' && (
        <div className="lc-wb-consult">
          <p role="alert">{sheet.message}</p>
          <Button variant="secondary" onClick={onClose}>閉じる</Button>
        </div>
      )}
      {sheet?.phase === 'form' && <EmbeddedForm ctx={ctx} def={sheet.def} onFunnel={onFunnel} onSubmitted={onSubmitted} />}
      {sheet?.phase === 'done' && <Consultation ctx={ctx} slug={slug} completionUrl={firstUrl(sheet.def.onSubmitMessageContent)} onClose={onClose} />}
    </Dialog>
  );
}
