// 一斉配信の作成と編集のフォーム。種別と本文、リンクするイベント、対象、配信のタイミングを1画面で決める。
// 作成は Idempotency-Key 相当の idempotencyKey（フォームを開いたときの UUID）を送り、二重に押しても1件にする。
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../../Button';
import { Card } from '../../layout';
import { ActionFeedback } from '../useRunAction';
import { Checkbox, RadioGroup, Select, TextField } from '../../form';
import { fromDatetimeLocal, nowDatetimeLocal, toDatetimeLocal } from '../format';
import { validateMessageContent } from '../messages';
import { MessageEditor, type MessageValue } from '../MessageEditor';
import { MessagePreview } from '../MessagePreview';
import { imageUploader, useRunAction } from '../useRunAction';
import { DedupSection, type DedupAccount, type DedupPreviewData } from './DedupSection';

export interface FormInitial {
  id: string;
  title: string;
  messageType: 'text' | 'image' | 'flex';
  messageContent: string;
  targetType: 'all' | 'tag' | 'segment' | 'multi-account-dedup';
  targetTagId: string | null;
  trackLinks: boolean;
  scheduledAt: string | null;
  accountIds: string[];
}

export interface BroadcastFormProps {
  mode: 'create' | 'edit';
  initial?: FormInitial;
  tags: Array<{ id: string; name: string }>;
  events: Array<{ id: string; name: string }>;
  /** 重複除外の配信先の候補（有効なアカウント、表示順） */
  accounts: DedupAccount[];
  /** 予約は owner・admin だけ */
  canSchedule: boolean;
  /** 選択中のアカウント名。単独配信の送信元 */
  accountName: string | null;
  onCancel: () => void;
  /** 編集の保存に成功したとき */
  onSaved?: () => void;
}

const EVENT_URL = (id: string) => `https://liff.line.me/{{liff_id}}/?page=event&id=${id}&liffId={{liff_id}}`;

interface Errors {
  title?: string;
  content?: string;
  tag?: string;
  accounts?: string;
  schedule?: string;
}

export function BroadcastForm({ mode, initial, tags, events, accounts, canSchedule, accountName, onCancel, onSaved }: BroadcastFormProps) {
  const { pending, error, run, clear } = useRunAction();
  const preview = useRunAction();
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const lockedDedup = mode === 'edit' && initial?.targetType === 'multi-account-dedup';
  const [title, setTitle] = useState(initial?.title ?? '');
  const [message, setMessage] = useState<MessageValue>({ type: initial?.messageType ?? 'text', content: initial?.messageContent ?? '' });
  const [trackLinks, setTrackLinks] = useState(initial?.trackLinks ?? true);
  const [targetType, setTargetType] = useState<'all' | 'tag' | 'multi-account-dedup'>(
    initial?.targetType === 'tag' || initial?.targetType === 'multi-account-dedup' ? initial.targetType : 'all',
  );
  const [tagId, setTagId] = useState(initial?.targetTagId ?? '');
  const [selected, setSelected] = useState<string[]>(accounts.map((a) => a.id));
  const [order, setOrder] = useState<string[]>(accounts.map((a) => a.id));
  const [scheduleMode, setScheduleMode] = useState<'draft' | 'scheduled'>(initial?.scheduledAt ? 'scheduled' : 'draft');
  const [scheduledLocal, setScheduledLocal] = useState(toDatetimeLocal(initial?.scheduledAt));
  const [errors, setErrors] = useState<Errors>({});
  const [dedupPreview, setDedupPreview] = useState<DedupPreviewData | null>(null);

  const priority = useMemo(() => order.filter((id) => selected.includes(id)), [order, selected]);
  const dedupKey = `${priority.join(',')}|${tagId}`;
  const latest = useRef(0);

  useEffect(() => {
    if (targetType !== 'multi-account-dedup' || lockedDedup) return;
    if (priority.length === 0) {
      setDedupPreview(null);
      return;
    }
    const seq = ++latest.current;
    const timer = setTimeout(async () => {
      const res = await preview.run('dedup-preview', '/admin/broadcasts?dedupPreview', {
        data: { accountIds: priority, dedupPriority: priority, targetTagId: tagId || null },
      });
      const result = res?.result as { kind?: string; preview?: DedupPreviewData } | undefined;
      if (seq === latest.current && result?.kind === 'dedupPreview' && result.preview) setDedupPreview(result.preview);
    }, 500);
    return () => clearTimeout(timer);
    // dedupKey が priority と tagId をまとめている
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetType, lockedDedup, dedupKey]);

  const appendEvent = (id: string) => {
    if (!id) return;
    const url = EVENT_URL(id);
    if (message.content.includes(url)) return;
    setMessage({ type: 'text', content: message.content ? `${message.content.replace(/\s+$/, '')}\n${url}` : url });
  };

  const submit = async () => {
    const next: Errors = {};
    if (!title.trim()) next.title = '配信タイトルを入力してください。';
    else if (title.trim().length > 100) next.title = '配信タイトルは 100 字以内にしてください。';
    const invalid = validateMessageContent(message.type, message.content);
    if (invalid) next.content = invalid;
    if (targetType === 'tag' && !tagId) next.tag = 'タグで絞り込むときは、タグを選んでください。';
    if (targetType === 'multi-account-dedup' && !lockedDedup && selected.length === 0) next.accounts = '配信先のアカウントを1つ以上選んでください。';
    let scheduledAt: string | null | undefined = canSchedule ? null : mode === 'create' ? null : undefined;
    if (canSchedule && scheduleMode === 'scheduled') {
      const iso = fromDatetimeLocal(scheduledLocal);
      if (!iso) next.schedule = '予約の日時を入力してください。';
      else if (scheduledLocal <= nowDatetimeLocal()) next.schedule = '予約の日時は、今より後にしてください。';
      else scheduledAt = iso;
    }
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    const dedup = targetType === 'multi-account-dedup';
    const data = {
      ...(mode === 'edit' ? { id: initial?.id } : { idempotencyKey }),
      title: title.trim(),
      messageType: message.type,
      messageContent: message.content,
      targetType,
      targetTagId: targetType === 'all' ? null : tagId || null,
      trackLinks: message.type === 'image' ? false : trackLinks,
      scheduledAt,
      ...(dedup ? { accountIds: lockedDedup ? (initial?.accountIds ?? []) : priority, dedupPriority: lockedDedup ? [] : priority } : {}),
    };
    const res = await run('submit', mode === 'create' ? '/admin/broadcasts?create' : '/admin/broadcasts?update', {
      data,
      success: mode === 'edit' ? '配信の内容を保存しました。' : undefined,
    });
    if (res && mode === 'edit') onSaved?.();
  };

  const headingTitle = mode === 'create' ? '新規配信' : '配信の内容を編集';

  return (
    <Card title={headingTitle} className="lc-broadcast-form">
      <form
        className="lc-stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <ActionFeedback error={error} notice={null} onDismiss={clear} errorTitle="保存できませんでした" />
        <div className="lc-delivery-split">
          <div className="lc-stack">
            <TextField label="配信タイトル" required maxLength={100} value={title} error={errors.title} onChange={(e) => setTitle(e.target.value)} hint="管理用の名前。友だちには届きません。" />
            <MessageEditor
              value={message}
              onChange={setMessage}
              error={errors.content}
              name="broadcast-message-type"
              textHint="{{name}} で友だちの表示名、{{liff_id}} で LIFF の ID を差し込めます。"
              onUploadImage={imageUploader(run, '/admin/broadcasts?uploadImage')}
            />
            {message.type === 'text' && events.length > 0 && (
              <Select
                label="リンクするイベント"
                placeholder="リンクしない"
                value=""
                hint="選ぶと、本文の末尾にそのイベントの予約ページの URL を足します。{{liff_id}} は送るときに友だちのアカウントの値に置き換わります。"
                options={events.map((ev) => ({ value: ev.id, label: ev.name }))}
                onChange={(e) => appendEvent(e.target.value)}
              />
            )}
            {message.type !== 'image' && (
              <Checkbox
                label="リンクを短縮する（クリックを計測する）"
                hint="本文の URL を計測用の短い URL に置き換え、クリック数を数えます。"
                checked={trackLinks}
                onChange={(e) => setTrackLinks(e.target.checked)}
              />
            )}

            {lockedDedup ? (
              <p>
                配信対象：<strong>複数アカウント重複除外</strong>。対象のアカウントと優先順は、作成したあとは変えられません。
              </p>
            ) : (
              <>
                <RadioGroup
                  label="配信対象"
                  name="broadcast-target"
                  required
                  value={targetType}
                  onChange={(v) => setTargetType(v as typeof targetType)}
                  options={[
                    { value: 'all', label: '全員', hint: accountName ? `${accountName} の友だち全員（追従中）` : '選択中のアカウントの友だち全員' },
                    { value: 'tag', label: 'タグで絞り込み' },
                    ...(mode === 'create' ? [{ value: 'multi-account-dedup', label: '複数アカウント重複除外', hint: '同じ人が複数のアカウントにいても、1通だけ送ります。' }] : []),
                  ]}
                />
                {targetType === 'tag' &&
                  (tags.length === 0 ? (
                    <p>タグがまだありません。先にタグ管理でタグを作ってください。</p>
                  ) : (
                    <Select
                      label="タグ"
                      required
                      placeholder="選んでください"
                      value={tagId}
                      error={errors.tag}
                      onChange={(e) => setTagId(e.target.value)}
                      options={tags.map((t) => ({ value: t.id, label: t.name }))}
                    />
                  ))}
                {targetType === 'multi-account-dedup' && (
                  <DedupSection
                    accounts={accounts}
                    selected={selected}
                    order={order}
                    onSelectedChange={setSelected}
                    onOrderChange={setOrder}
                    tags={tags}
                    tagId={tagId}
                    onTagChange={setTagId}
                    preview={dedupPreview}
                    previewPending={preview.pending !== null}
                    previewError={preview.error}
                    error={errors.accounts}
                  />
                )}
              </>
            )}

            {canSchedule ? (
              <>
                <RadioGroup
                  label="配信のタイミング"
                  name="broadcast-schedule"
                  required
                  value={scheduleMode}
                  onChange={(v) => setScheduleMode(v as typeof scheduleMode)}
                  options={[
                    { value: 'draft', label: '下書きとして保存', hint: '作ったあと、詳細の画面で確かめてから送ります。' },
                    { value: 'scheduled', label: '予約配信', hint: '日本時間で指定した時刻に自動で送ります。' },
                  ]}
                />
                {scheduleMode === 'scheduled' && (
                  <TextField
                    label="予約の日時（日本時間）"
                    required
                    type="datetime-local"
                    value={scheduledLocal}
                    error={errors.schedule}
                    min={nowDatetimeLocal()}
                    onChange={(e) => setScheduledLocal(e.target.value)}
                    width={24}
                  />
                )}
              </>
            ) : (
              <p>配信の予約と送信はオーナーか管理者だけができます。ここでは下書きとして保存します。</p>
            )}
          </div>
          <div className="lc-broadcast-form__preview">
            <MessagePreview type={message.type} content={message.content} />
          </div>
        </div>
        <div className="lc-delivery-actions">
          <Button type="submit" loading={pending === 'submit'} icon="check">
            {mode === 'create' ? (scheduleMode === 'scheduled' && canSchedule ? '予約して作成' : '下書きを作成') : '保存'}
          </Button>
          <Button variant="secondary" onClick={onCancel}>
            キャンセル
          </Button>
        </div>
      </form>
    </Card>
  );
}
