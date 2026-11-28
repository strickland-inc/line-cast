// 一括プレビュー。起点の日時（JST）を変えるたびに action で時刻表を作り直し、ステップごとの予定と本文を折りたたみで見せる。
import { useEffect, useState } from 'react';
import { Dialog } from '../../Dialog';
import { LoadingState, Notification } from '../../feedback';
import { TextField } from '../../form';
import { formatDateTime, fromDatetimeLocal, nowDatetimeLocal } from '../format';
import { MessagePreview } from '../MessagePreview';
import type { useRunAction } from '../useRunAction';

type Run = ReturnType<typeof useRunAction>['run'];

interface Timeline {
  startAt: string;
  steps: Array<{ stepOrder: number; deliveryAt: string; deliveryAtLabel: string; messageType: string; messageContent: string }>;
}

export interface BulkPreviewDialogProps {
  open: boolean;
  onClose: () => void;
  scenarioId: string;
  run: Run;
}

export function BulkPreviewDialog({ open, onClose, scenarioId, run }: BulkPreviewDialogProps) {
  const [start, setStart] = useState(() => nowDatetimeLocal());
  const [timeline, setTimeline] = useState<Timeline | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    const startAt = fromDatetimeLocal(start);
    if (!startAt) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      const res = await run('preview', `/admin/scenarios/detail?preview&id=${encodeURIComponent(scenarioId)}`, { data: { scenarioId, startAt } });
      if (cancelled) return;
      setLoading(false);
      const result = res?.result as ({ kind?: string } & Timeline) | undefined;
      if (result?.kind === 'preview') {
        setTimeline(result);
        setFailed(false);
      } else {
        setFailed(true);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, start, scenarioId, run]);

  return (
    <Dialog open={open} onClose={onClose} title="一括プレビュー" description="起点の日時に登録した友だちへ、いつ何が届くかを並べます。揺らぎは含みません。" size="lg">
      <div className="lc-stack lc-stack--sm">
        <TextField label="起点の日時（日本時間）" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
        <div aria-live="polite">
          {loading && <LoadingState label="配信予定を計算中" />}
          {failed && !loading && (
            <Notification type="error" title="プレビューを作れませんでした" headingLevel={3}>
              <p>日時を確かめて、もう一度お試しください。</p>
            </Notification>
          )}
        </div>
        {timeline && !loading && (
          timeline.steps.length === 0 ? (
            <p>ステップがまだありません。</p>
          ) : (
            <ol className="lc-preview-timeline">
              {timeline.steps.map((s) => (
                <li key={s.stepOrder}>
                  <details>
                    <summary>
                      ステップ {s.stepOrder}・{s.deliveryAtLabel}・{formatDateTime(s.deliveryAt)}
                    </summary>
                    <MessagePreview type={s.messageType} content={s.messageContent} label={`ステップ ${s.stepOrder} の本文`} />
                  </details>
                </li>
              ))}
            </ol>
          )
        )}
      </div>
    </Dialog>
  );
}
