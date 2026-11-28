// 編集画面の「コメント演出」タブ。動画に合わせて流すサクラコメントの行と、JSON の一括インポート。
import { useState } from 'react';
import { Button, Card, ErrorState, Notification, TextField, Textarea } from '../../index';
import type { RunOptions, RunResult } from '../useRunAction';
import { COMMENT_BODY_MAX, COMMENT_MIN_SECONDS, COMMENT_NAME_MAX, checkComment, parseCommentImport, type SakuraComment } from './model';

interface Row {
  at: string;
  name: string;
  body: string;
}

const toRow = (c: SakuraComment): Row => ({ at: String(c.atSeconds), name: c.authorName, body: c.body });

export interface CommentsPanelProps {
  webinarId: string;
  /** 読み込めなかったときは null。その間は保存できない */
  comments: SakuraComment[] | null;
  pending: boolean;
  run: (key: string, url: string, options?: RunOptions) => Promise<RunResult | null>;
  /** owner・admin 以外は見るだけ。編集の入力と保存のボタンを出さない */
  readOnly?: boolean;
}

export function CommentsPanel({ webinarId, comments, pending, run, readOnly = false }: CommentsPanelProps) {
  const [rows, setRows] = useState<Row[]>(() => (comments ?? []).map(toRow));
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<string[]>([]);

  if (comments === null) {
    return (
      <ErrorState
        title="コメントを読み込めませんでした"
        description="今あるコメントを消さないよう、保存を止めています。画面を読み込み直してください。"
      />
    );
  }

  if (readOnly) {
    return (
      <div className="lc-stack">
        {comments.length === 0 ? (
          <p>コメントはまだありません。</p>
        ) : (
          <ol className="lc-wb-cta-list" aria-label="サクラコメントの一覧">
            {comments.map((c, i) => (
              <li key={i} className="lc-wb-comment">
                <p>
                  {c.atSeconds} 秒　{c.authorName}　{c.body}
                </p>
              </li>
            ))}
          </ol>
        )}
      </div>
    );
  }

  const update = (index: number, patch: Partial<Row>) => setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));

  const doImport = () => {
    const parsed = parseCommentImport(importText);
    if ('error' in parsed) {
      setImportError(parsed.error);
      setImportNotice(null);
      return;
    }
    setRows(parsed.rows.map(toRow));
    setImportText('');
    setImportError(null);
    setImportNotice(`${parsed.rows.length} 件を読み込みました。「コメントを保存」を押すと確定します。`);
  };

  const save = async () => {
    const errors: string[] = [];
    const out: SakuraComment[] = [];
    rows.forEach((r, i) => {
      const checked = checkComment({ atSeconds: r.at.trim() === '' ? null : Number(r.at), authorName: r.name, body: r.body });
      if ('error' in checked) errors.push(`${i + 1}行目が不正です。${checked.error}`);
      else out.push(checked.row);
    });
    setRowErrors(errors);
    if (errors.length > 0) return;
    const sorted = [...out].sort((a, b) => a.atSeconds - b.atSeconds);
    const res = await run('save-comments', '/admin/webinars/edit?saveComments', {
      data: { id: webinarId, comments: sorted },
      success: `コメントを ${sorted.length} 件保存しました。`,
    });
    if (res) setRows(sorted.map(toRow));
  };

  return (
    <div className="lc-stack">
      <p>動画の位置（秒）に合わせて、サクラのコメントがチャット欄に流れます。マイナスの秒数は開始前の待機ルームで流れます（{COMMENT_MIN_SECONDS} 秒まで）。</p>
      <Card title="JSON で一括インポート" headingLevel={3}>
        <div className="lc-stack">
          <Textarea
            label="インポートする JSON"
            rows={5}
            hint={'形式の例 [{"atSeconds":10,"authorName":"田中","body":"こんばんは"}]。読み込むと、今の行を置き換えます。'}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            error={importError}
          />
          {importNotice && <Notification type="success" title={importNotice} />}
          <div>
            <Button type="button" variant="secondary" onClick={doImport} disabled={importText.trim() === ''}>
              JSON を読み込む
            </Button>
          </div>
        </div>
      </Card>

      {rowErrors.length > 0 && (
        <Notification type="error" title="コメントを保存できませんでした">
          <ul>
            {rowErrors.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </Notification>
      )}
      {rows.length === 0 && <p>コメントはまだありません。</p>}
      <ol className="lc-wb-cta-list" aria-label="サクラコメントの一覧">
        {rows.map((row, i) => (
          <li key={i} className="lc-wb-comment">
            <div className="lc-wb-grid">
              <TextField label={`${i + 1}行目の秒数`} type="number" width={10} value={row.at} onChange={(e) => update(i, { at: e.target.value })} />
              <TextField label={`${i + 1}行目の名前`} maxLength={COMMENT_NAME_MAX} value={row.name} onChange={(e) => update(i, { name: e.target.value })} />
            </div>
            <Textarea label={`${i + 1}行目の本文`} rows={2} hint={`${COMMENT_BODY_MAX} 字まで（今 ${row.body.length} 字）。`} value={row.body} onChange={(e) => update(i, { body: e.target.value })} />
            <Button type="button" size="sm" variant="tertiary" icon="trash" aria-label={`${i + 1}行目のコメントを削除`} onClick={() => setRows((prev) => prev.filter((_, j) => j !== i))}>
              削除
            </Button>
          </li>
        ))}
      </ol>
      <div className="lc-delivery-actions">
        <Button type="button" variant="secondary" icon="plus" onClick={() => setRows((prev) => [...prev, { at: '0', name: '', body: '' }])}>
          コメントを追加
        </Button>
        <Button type="button" loading={pending} onClick={() => void save()}>
          コメントを保存
        </Button>
      </div>
    </div>
  );
}
