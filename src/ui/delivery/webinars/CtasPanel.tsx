// 編集画面の「CTA・フォーム」タブ。指定した時間にチャット欄へ CTA のカードを出す。
// 保存は全件の置き換え。最初の読み込みに失敗している間は、空で上書きして既存を消さないよう保存を止める。
import { useState } from 'react';
import { Button, Card, Checkbox, ErrorState, Notification, Select, TextField, Textarea } from '../../index';
import type { RunOptions, RunResult } from '../useRunAction';
import { formatMinSec, parseMinSec } from './model';

export interface CtaRowData {
  atSeconds: number;
  kind: 'form' | 'url';
  title: string;
  body: string | null;
  buttonLabel: string;
  autoOpen: boolean;
  formId: string | null;
  url: string | null;
}

export interface FormOption {
  id: string;
  name: string;
  isActive: boolean;
}

interface Row {
  time: string;
  kind: 'form' | 'url';
  formId: string;
  url: string;
  autoOpen: boolean;
  title: string;
  body: string;
  buttonLabel: string;
}

type RowErrors = Partial<Record<'time' | 'formId' | 'url' | 'title' | 'body' | 'buttonLabel', string>>;

const MAX_CTAS = 20;
const KIND_OPTIONS = [
  { value: 'form', label: 'フォーム' },
  { value: 'url', label: 'URL' },
];

function toRow(cta: CtaRowData): Row {
  return {
    time: formatMinSec(cta.atSeconds),
    kind: cta.kind,
    formId: cta.formId ?? '',
    url: cta.url ?? '',
    autoOpen: cta.autoOpen,
    title: cta.title,
    body: cta.body ?? '',
    buttonLabel: cta.buttonLabel,
  };
}

const emptyRow = (): Row => ({ time: '45:00', kind: 'form', formId: '', url: '', autoOpen: false, title: '', body: '', buttonLabel: '' });

/** 全行を検査する。誤りの無い行は空のオブジェクト */
export function checkCtaRows(rows: Row[]): RowErrors[] {
  return rows.map((row, i) => {
    const e: RowErrors = {};
    if (parseMinSec(row.time) === null) e.time = `${i + 1}行目の表示時間が不正です（例 45:00 または秒数）。`;
    if (row.kind === 'form' && !row.formId) e.formId = 'フォームを選んでください。';
    if (row.kind === 'url' && !/^https?:\/\//.test(row.url.trim())) e.url = 'http か https で始まる URL を入力してください。';
    if (!row.title.trim()) e.title = 'カードの見出しを入力してください。';
    else if (row.title.trim().length > 100) e.title = 'カードの見出しは 100 字以内にしてください。';
    if (row.body.trim().length > 300) e.body = '補足文は 300 字以内にしてください。';
    if (!row.buttonLabel.trim()) e.buttonLabel = 'ボタンの文言を入力してください。';
    else if (row.buttonLabel.trim().length > 50) e.buttonLabel = 'ボタンの文言は 50 字以内にしてください。';
    return e;
  });
}

export interface CtasPanelProps {
  webinarId: string;
  /** 読み込めなかったときは null。その間は保存できない */
  ctas: CtaRowData[] | null;
  forms: FormOption[] | null;
  pending: boolean;
  run: (key: string, url: string, options?: RunOptions) => Promise<RunResult | null>;
  /** owner・admin 以外は見るだけ。編集の入力と保存のボタンを出さない */
  readOnly?: boolean;
}

export function CtasPanel({ webinarId, ctas, forms, pending, run, readOnly = false }: CtasPanelProps) {
  const [rows, setRows] = useState<Row[]>(() => (ctas ?? []).map(toRow));
  const [errors, setErrors] = useState<RowErrors[]>([]);

  if (ctas === null) {
    return (
      <ErrorState
        title="CTA のカードを読み込めませんでした"
        description="今ある CTA を消さないよう、保存を止めています。画面を読み込み直してください。"
      />
    );
  }

  if (readOnly) {
    const formName = (id: string | null) => (forms ?? []).find((f) => f.id === id)?.name ?? '（不明なフォーム）';
    return (
      <div className="lc-stack">
        {ctas.length === 0 ? (
          <p>CTA のカードはまだありません。</p>
        ) : (
          <ol className="lc-wb-cta-list" aria-label="CTA のカードの一覧">
            {ctas.map((cta, i) => (
              <li key={i}>
                <Card title={`${formatMinSec(cta.atSeconds)}　${cta.title}`} headingLevel={3}>
                  <p>
                    {cta.kind === 'form' ? `フォーム「${formName(cta.formId)}」` : `URL ${cta.url ?? ''}`}、ボタン「{cta.buttonLabel}」
                    {cta.body ? `。${cta.body}` : ''}
                  </p>
                </Card>
              </li>
            ))}
          </ol>
        )}
      </div>
    );
  }

  const update = (index: number, patch: Partial<Row>) => setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  const formOptions = (forms ?? []).map((f) => ({ value: f.id, label: f.isActive ? f.name : `${f.name}（無効）`, disabled: !f.isActive }));
  const summary = errors.filter((e) => Object.keys(e).length > 0).length;

  const save = async () => {
    const found = checkCtaRows(rows);
    setErrors(found);
    if (found.some((e) => Object.keys(e).length > 0)) return;
    const payload = rows
      .map((r) => ({
        atSeconds: parseMinSec(r.time) ?? 0,
        kind: r.kind,
        title: r.title.trim(),
        body: r.body.trim(),
        buttonLabel: r.buttonLabel.trim(),
        autoOpen: r.kind === 'form' && r.autoOpen,
        formId: r.kind === 'form' ? r.formId : null,
        url: r.kind === 'url' ? r.url.trim() : null,
      }))
      .sort((a, b) => a.atSeconds - b.atSeconds);
    const res = await run('save-ctas', '/admin/webinars/edit?saveCtas', {
      data: { id: webinarId, ctas: payload },
      success: `CTA を ${payload.length} 件保存しました。`,
    });
    if (res) {
      setRows(payload.map((p) => toRow({ ...p, body: p.body || null })));
      setErrors([]);
    }
  };

  return (
    <div className="lc-stack">
      <p>
        指定した時間に、チャット欄へ CTA のカードが流れます。「フォーム」はウェビナーの中でそのまま回答でき、フォームに設定したタグの付与とシナリオが動きます。「URL」は外部のページを開きます。
      </p>
      {forms === null && (
        <Notification type="warning" title="フォームの一覧を読み込めませんでした" announce="none">
          <p>種別が「フォーム」の行では、フォームを選べません。読み込み直してください。</p>
        </Notification>
      )}
      {summary > 0 && (
        <Notification type="error" title={`${summary} 行に入力の誤りがあります`}>
          <ul>
            {errors.flatMap((e, i) => Object.values(e).map((m, j) => <li key={`${i}-${j}`}>{e.time === m ? m : `${i + 1}行目：${m}`}</li>))}
          </ul>
        </Notification>
      )}
      {rows.length === 0 && <p>CTA のカードはまだありません。</p>}
      <ol className="lc-wb-cta-list" aria-label="CTA のカードの一覧">
        {rows.map((row, i) => {
          const e = errors[i] ?? {};
          return (
            <li key={i}>
              <Card title={`${i + 1} 件目のカード`} headingLevel={3}
                actions={
                  <Button type="button" size="sm" variant="tertiary" icon="trash" aria-label={`${i + 1} 件目のカードを削除`} onClick={() => {
                    setRows((prev) => prev.filter((_, j) => j !== i));
                    setErrors([]);
                  }}>
                    削除
                  </Button>
                }
              >
                <div className="lc-stack">
                  <div className="lc-wb-grid">
                    <TextField
                      label={`${i + 1} 件目の表示時間`}
                      required
                      hint="動画の開始からの時間。45:00 か、秒数で書きます。"
                      value={row.time}
                      onChange={(ev) => update(i, { time: ev.target.value })}
                      error={e.time}
                    />
                    <Select label={`${i + 1} 件目の種別`} value={row.kind} options={KIND_OPTIONS} onChange={(ev) => update(i, { kind: ev.target.value === 'url' ? 'url' : 'form' })} />
                    {row.kind === 'form' ? (
                      <Select
                        label={`${i + 1} 件目のフォーム`}
                        required
                        value={row.formId}
                        placeholder="フォームを選んでください"
                        options={formOptions}
                        onChange={(ev) => update(i, { formId: ev.target.value })}
                        error={e.formId}
                      />
                    ) : (
                      <TextField
                        label={`${i + 1} 件目の URL`}
                        required
                        type="url"
                        placeholder="https://example.com"
                        value={row.url}
                        onChange={(ev) => update(i, { url: ev.target.value })}
                        error={e.url}
                      />
                    )}
                  </div>
                  {row.kind === 'form' && (
                    <Checkbox label="表示と同時にフォームを自動で開く" checked={row.autoOpen} onChange={(ev) => update(i, { autoOpen: ev.target.checked })} />
                  )}
                  <TextField label={`${i + 1} 件目のカードの見出し`} required value={row.title} onChange={(ev) => update(i, { title: ev.target.value })} error={e.title} />
                  <Textarea label={`${i + 1} 件目の補足文`} rows={2} hint="300 字まで。" value={row.body} onChange={(ev) => update(i, { body: ev.target.value })} error={e.body} />
                  <TextField label={`${i + 1} 件目のボタンの文言`} required value={row.buttonLabel} onChange={(ev) => update(i, { buttonLabel: ev.target.value })} error={e.buttonLabel} />
                </div>
              </Card>
            </li>
          );
        })}
      </ol>
      <div className="lc-delivery-actions">
        <Button
          type="button"
          variant="secondary"
          icon="plus"
          disabled={rows.length >= MAX_CTAS}
          onClick={() => setRows((prev) => [...prev, emptyRow()])}
        >
          カードを追加
        </Button>
        <Button type="button" loading={pending} onClick={() => void save()}>
          CTA を保存
        </Button>
      </div>
      {rows.length >= MAX_CTAS && <p>CTA は 20 件までです。</p>}
    </div>
  );
}
