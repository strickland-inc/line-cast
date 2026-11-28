// 設定タブの「動画のアップロード」。HLS のファイルを1つずつページの action（?uploadAsset）へ送り、
// そろったら公開に切り替える（?publishVideo）。ブラウザから /api は呼ばない。
import { useRef, useState } from 'react';
import { Button, Card, Notification, TextField } from '../../index';
import type { RunOptions, RunResult } from '../useRunAction';
import { planUpload, type UploadPlan } from './model';

export interface VideoUploadProps {
  webinarId: string;
  videoPrefix: string | null;
  durationMinutes: number;
  run: (key: string, url: string, options?: RunOptions) => Promise<RunResult | null>;
}

export function VideoUpload({ webinarId, videoPrefix, durationMinutes, run }: VideoUploadProps) {
  const [plan, setPlan] = useState<UploadPlan | null>(null);
  const [minutes, setMinutes] = useState(String(durationMinutes));
  const [progress, setProgress] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const revision = useRef<string | null>(null);

  const choose = (list: FileList | null) => {
    setPlan(list && list.length > 0 ? planUpload(Array.from(list)) : null);
    revision.current = null;
    setFailed(null);
    setProgress(null);
    setWarning(null);
  };

  const start = async () => {
    if (!plan || plan.problems.length > 0 || busy) return;
    const m = Number(minutes);
    if (!Number.isFinite(m) || m < 1) {
      setFailed('動画の長さは 1 分以上にしてください。');
      return;
    }
    setBusy(true);
    setFailed(null);
    revision.current ??= String(Date.now());
    const total = plan.files.length;
    for (let i = 0; i < total; i++) {
      const item = plan.files[i]!;
      setProgress(`${i + 1} / ${total} 件目 ${item.path} を送信中`);
      const res = await run('upload-video', '/admin/webinars/edit?uploadAsset', {
        data: { id: webinarId, revision: revision.current, path: item.path, file: item.file },
      });
      if (!res) {
        setFailed(`${item.path} を送信できませんでした。もう一度「アップロードして公開」を押すと、同じ場所から続けて送り直します。`);
        setProgress(`${i} / ${total} 件を送信済み`);
        setBusy(false);
        return;
      }
    }
    setProgress(`${total} / ${total} 件を送信しました。公開に切り替えています`);
    const res = await run('publish-video', '/admin/webinars/edit?publishVideo', {
      data: { id: webinarId, revision: revision.current, durationMinutes: m },
      success: '動画を公開に切り替えました。',
    });
    setBusy(false);
    if (!res) {
      setFailed('公開に切り替えられませんでした。ファイルがそろっているか確かめて、もう一度押してください。');
      return;
    }
    const result = res.result as { warning?: string } | undefined;
    if (result?.warning) setWarning(result.warning);
    setProgress(`${total} 件のアップロードと公開の切り替えが終わりました。`);
    revision.current = null;
    setPlan(null);
  };

  return (
    <Card title="動画のアップロード" headingLevel={2}>
      <div className="lc-stack">
        <p>
          現在の動画：<code>{videoPrefix ?? '未設定'}</code>
        </p>
        <p>
          ffmpeg などで HLS に変換したフォルダを選びます。フォルダの直下に <code>master.m3u8</code>、その下にバリアントの <code>.m3u8</code> と <code>.ts</code> のセグメントが要ります。.m3u8 と .ts 以外のファイルは送りません。1 ファイルは 20MB までです。
          公開に切り替えるまで、視聴者の動画は変わりません。公開の状態は「基本情報」の状態で決まります。
        </p>
        <div className="lc-upload">
          <label className="lc-upload__label" htmlFor="wb-dir">
            動画のフォルダを選ぶ
          </label>
          <input
            id="wb-dir"
            className="lc-upload__input"
            type="file"
            multiple
            disabled={busy}
            webkitdirectory=""
            onChange={(e) => choose(e.target.files)}
          />
          <label className="lc-upload__label" htmlFor="wb-files">
            またはファイルを選ぶ
          </label>
          <input id="wb-files" className="lc-upload__input" type="file" multiple accept=".m3u8,.ts" disabled={busy} onChange={(e) => choose(e.target.files)} />
        </div>
        {plan && (
          <div className="lc-stack lc-stack--sm" aria-live="polite">
            <p>
              送るファイル {plan.files.length} 件
              {plan.skipped.length > 0 && `（対象外の ${plan.skipped.length} 件は送りません）`}
            </p>
            {plan.problems.length > 0 && (
              <Notification type="error" title="このままではアップロードできません">
                <ul>
                  {plan.problems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </Notification>
            )}
          </div>
        )}
        <TextField label="動画の長さ（分）" type="number" min={1} width={8} value={minutes} onChange={(e) => setMinutes(e.target.value)} disabled={busy} />
        <div>
          <Button type="button" icon="plus" loading={busy} disabled={!plan || plan.files.length === 0 || plan.problems.length > 0} onClick={() => void start()}>
            アップロードして公開
          </Button>
        </div>
        {progress && <p role="status">{progress}</p>}
        {failed && (
          <Notification type="error" title="アップロードが止まりました">
            <p>{failed}</p>
          </Notification>
        )}
        {warning && (
          <Notification type="warning" title="視聴中の人への影響">
            <p>{warning}</p>
          </Notification>
        )}
      </div>
    </Card>
  );
}
