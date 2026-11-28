// テンプレートの詳細。プレビュー、名前と本文の編集（変えた項目だけ送る）、使われている場所の一覧。
import { Link } from '@void/react';
import { useState } from 'react';
import type { Href } from 'void/routes';
import { Button } from '../../Button';
import { Dialog } from '../../Dialog';
import { Notification, StatusBadge } from '../../feedback';
import { TextField } from '../../form';
import { formatDateTime } from '../format';
import { MessageEditor, type MessageValue } from '../MessageEditor';
import { MessagePreview } from '../MessagePreview';
import { messageTypeLabel, validateMessageContent } from '../messages';
import { imageUploader, type useRunAction } from '../useRunAction';

type Run = ReturnType<typeof useRunAction>['run'];

export interface TemplateDetail {
  id: string;
  name: string;
  category: string;
  messageType: string;
  messageContent: string;
  createdAt: string;
  updatedAt: string;
  usedBy: {
    autoReplies: Array<{ id: string; keyword: string; matchType: string }>;
    automations: Array<{ id: string; name: string; eventType: string }>;
  };
  scenarioSteps: Array<{ scenarioId: string; scenarioName: string; stepId: string; stepOrder: number }>;
}

export const MATCH_TYPE_LABEL: Record<string, string> = { exact: '完全一致', contains: '部分一致' };

export const EVENT_TYPE_LABEL: Record<string, string> = {
  friend_add: '友だち追加',
  tag_change: 'タグの変更',
  score_threshold: 'スコアの到達',
  cv_fire: 'コンバージョン',
  message_received: 'メッセージ受信',
};

export function usageTotal(detail: Pick<TemplateDetail, 'usedBy' | 'scenarioSteps'>): number {
  return detail.usedBy.autoReplies.length + detail.usedBy.automations.length + detail.scenarioSteps.length;
}

export interface TemplateDetailDialogProps {
  /** null のあいだは閉じている */
  detail: TemplateDetail | null;
  /** owner か admin。false なら名前と本文の編集、保存、削除を出さず、見るだけにする */
  canManage: boolean;
  onClose: () => void;
  onRequestDelete: () => void;
  run: Run;
  pending: string | null;
  error: string | null;
}

export function TemplateDetailDialog({ detail, canManage, onClose, onRequestDelete, run, pending, error }: TemplateDetailDialogProps) {
  // 保存のあとは loader が新しい detail を返すので、その版が変わったら入力を取り直す
  const version = detail ? `${detail.id}:${detail.updatedAt}` : '';
  const [syncedVersion, setSyncedVersion] = useState(version);
  const [name, setName] = useState(detail?.name ?? '');
  const [message, setMessage] = useState<MessageValue>({ type: 'text', content: '' });
  const [errors, setErrors] = useState<{ name?: string; content?: string }>({});
  if (version !== syncedVersion) {
    setSyncedVersion(version);
    setName(detail?.name ?? '');
    setMessage({ type: (detail?.messageType ?? 'text') as MessageValue['type'], content: detail?.messageContent ?? '' });
    setErrors({});
  }
  const current = message;

  const save = async () => {
    if (!detail) return;
    const next: typeof errors = {};
    const trimmed = name.trim();
    if (!trimmed) next.name = 'テンプレート名を入力してください。';
    else if (trimmed.length > 100) next.name = 'テンプレート名は 100 字以内にしてください。';
    const problem = validateMessageContent(detail.messageType, current.content);
    if (problem) next.content = problem;
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    const data: Record<string, unknown> = { id: detail.id };
    if (trimmed !== detail.name) data.name = trimmed;
    if (current.content !== detail.messageContent) data.messageContent = current.content;
    if (Object.keys(data).length === 1) return;
    await run('update', '/admin/templates?update', { data, success: 'テンプレートを保存しました。' });
  };

  const dirty = detail ? name.trim() !== detail.name || current.content !== detail.messageContent : false;
  const scenarioUsed = detail ? detail.scenarioSteps.length > 0 : false;
  const total = detail ? usageTotal(detail) : 0;

  return (
    <Dialog
      open={detail !== null}
      onClose={onClose}
      size="lg"
      title="テンプレートの詳細"
      description={detail ? `${detail.name}、${messageTypeLabel(detail.messageType)}、カテゴリ ${detail.category}、更新 ${formatDateTime(detail.updatedAt)}` : undefined}
      actions={
        detail &&
        (canManage ? (
          <>
            <Button variant="tertiary" icon="trash" onClick={onRequestDelete}>
              削除
            </Button>
            <Button variant="secondary" onClick={onClose}>
              閉じる
            </Button>
            <Button onClick={save} loading={pending === 'update'} disabled={!dirty}>
              保存する
            </Button>
          </>
        ) : (
          <Button variant="secondary" onClick={onClose}>
            閉じる
          </Button>
        ))
      }
    >
      {detail && (
        <div className="lc-stack">
          {error && (
            <Notification type="error" title="保存できませんでした" headingLevel={3}>
              <p>{error}</p>
            </Notification>
          )}
          <MessagePreview type={detail.messageType} content={current.content} label="プレビュー" />
          {canManage ? (
          <form
            className="lc-stack lc-stack--sm"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <TextField label="テンプレート名" required maxLength={100} value={name} error={errors.name} onChange={(e) => setName(e.target.value)} />
            <MessageEditor
              name="template-detail-type"
              lockType
              value={current}
              onChange={setMessage}
              error={errors.content}
              onUploadImage={imageUploader(run, '/admin/templates?uploadImage')}
            />
          </form>
          ) : (
            <p>テンプレート名は「{detail.name}」です。変更はオーナーと管理者だけができます。</p>
          )}
          <section className="lc-stack lc-stack--sm" aria-labelledby="template-usages">
            <h3 id="template-usages" className="lc-template-usages__title">
              使われている場所
            </h3>
            {total === 0 ? (
              <p>このテンプレートはどこからも使われていません。</p>
            ) : (
              <ul className="lc-template-usages" aria-label="使われている場所の一覧">
                {detail.usedBy.autoReplies.map((r) => (
                  <li key={`ar-${r.id}`}>
                    <StatusBadge tone="info">自動返信</StatusBadge>{' '}
                    <Link href={'/admin/auto-replies' as Href}>
                      キーワード「{r.keyword}」（{MATCH_TYPE_LABEL[r.matchType] ?? r.matchType}）
                    </Link>
                  </li>
                ))}
                {detail.usedBy.automations.map((a) => (
                  <li key={`au-${a.id}`}>
                    <StatusBadge tone="info">オートメーション</StatusBadge>{' '}
                    <Link href={'/admin/automations' as Href}>
                      {a.name}（{EVENT_TYPE_LABEL[a.eventType] ?? a.eventType}）
                    </Link>
                  </li>
                ))}
                {detail.scenarioSteps.map((s) => (
                  <li key={`st-${s.stepId}`}>
                    <StatusBadge tone="info">シナリオ</StatusBadge>{' '}
                    <Link href={`/admin/scenarios/detail?id=${encodeURIComponent(s.scenarioId)}` as Href}>
                      {s.scenarioName}（ステップ {s.stepOrder}）
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {scenarioUsed && <p className="lc-template-usages__note">このテンプレートを修正すると、上記すべてに一斉反映されます。</p>}
          </section>
        </div>
      )}
    </Dialog>
  );
}
