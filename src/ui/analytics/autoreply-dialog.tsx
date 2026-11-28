// /admin/auto-replies の作成と編集のダイアログ。
// 返信方法ごとに欄を出し分ける。誤りはサーバーが欄ごとの文で返し、欄の下に出す。
import { Link } from '@void/react';
import { useEffect, useState, type FormEvent } from 'react';
import type { Href } from 'void/routes';
import { Button } from '../Button';
import { Dialog } from '../Dialog';
import { Notification } from '../feedback';
import { Checkbox, RadioGroup, Select, Textarea, TextField } from '../form';
import { useServerAction } from './useServerAction';

export type ReplyMode = 'silent' | 'template' | 'text' | 'flex' | 'image';

export interface AutoReplyDraft {
  id: string | null;
  keyword: string;
  matchType: 'exact' | 'contains';
  mode: ReplyMode;
  templateId: string;
  text: string;
  flexJson: string;
  imageUrl: string;
  previewUrl: string;
  isActive: boolean;
  scope: 'account' | 'all';
}

export interface AutoReplyRuleLike {
  id: string;
  keyword: string;
  matchType: string;
  responseType: string;
  responseContent: string;
  templateId: string | null;
  lineAccountId: string | null;
  isActive: boolean;
}

export function emptyAutoReplyDraft(hasAccount: boolean): AutoReplyDraft {
  return {
    id: null,
    keyword: '',
    matchType: 'exact',
    mode: 'text',
    templateId: '',
    text: '',
    flexJson: '',
    imageUrl: '',
    previewUrl: '',
    isActive: true,
    scope: hasAccount ? 'account' : 'all',
  };
}

/** 保存されているルールを、ダイアログの欄に戻す */
export function draftFromRule(rule: AutoReplyRuleLike): AutoReplyDraft {
  const base = { ...emptyAutoReplyDraft(true), id: rule.id, keyword: rule.keyword, isActive: rule.isActive };
  const draft: AutoReplyDraft = {
    ...base,
    matchType: rule.matchType === 'contains' ? 'contains' : 'exact',
    scope: rule.lineAccountId ? 'account' : 'all',
  };
  if (rule.responseType === 'silent') return { ...draft, mode: 'silent' };
  if (rule.templateId) return { ...draft, mode: 'template', templateId: rule.templateId };
  if (rule.responseType === 'flex') {
    let pretty = rule.responseContent;
    try {
      pretty = JSON.stringify(JSON.parse(rule.responseContent), null, 2);
    } catch {
      // 読めない本文はそのまま出す
    }
    return { ...draft, mode: 'flex', flexJson: pretty };
  }
  if (rule.responseType === 'image') {
    try {
      const img = JSON.parse(rule.responseContent) as { originalContentUrl?: string; previewImageUrl?: string };
      return { ...draft, mode: 'image', imageUrl: img.originalContentUrl ?? '', previewUrl: img.previewImageUrl ?? '' };
    } catch {
      return { ...draft, mode: 'image', imageUrl: rule.responseContent };
    }
  }
  return { ...draft, mode: 'text', text: rule.responseContent };
}

export interface AutoReplyDialogProps {
  open: boolean;
  draft: AutoReplyDraft;
  templates: Array<{ id: string; name: string; messageType: string }>;
  accountName: string | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}

const MODE_OPTIONS: Array<{ value: ReplyMode; label: string; hint?: string }> = [
  { value: 'silent', label: '返信なし', hint: 'キーワードに一致しても返信しません（タグだけ付けるオートメーションなどと組み合わせます）。' },
  { value: 'template', label: 'テンプレート' },
  { value: 'text', label: 'テキスト' },
  { value: 'flex', label: 'Flex JSON' },
  { value: 'image', label: '画像' },
];

export function AutoReplyDialog({ open, draft, templates, accountName, onClose, onSaved }: AutoReplyDialogProps) {
  const [values, setValues] = useState<AutoReplyDraft>(draft);
  const save = useServerAction();
  const { reset } = save;
  useEffect(() => {
    if (open) {
      setValues(draft);
      reset();
    }
  }, [open, draft, reset]);

  const set = <K extends keyof AutoReplyDraft>(key: K, value: AutoReplyDraft[K]) => setValues((v) => ({ ...v, [key]: value }));
  const editing = values.id !== null;
  const formId = 'auto-reply-form';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const ok = await save.run('/admin/auto-replies?save', { ...values });
    if (ok) onSaved(editing ? `「${values.keyword}」を保存しました。` : `「${values.keyword}」を作成しました。`);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={editing ? '自動返信ルールを編集' : '自動返信ルールを作成'}
      size="lg"
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            キャンセル
          </Button>
          <Button type="submit" form={formId} loading={save.pending}>
            {editing ? '保存する' : '作成する'}
          </Button>
        </>
      }
    >
      <form id={formId} className="lc-an-form" onSubmit={submit} noValidate>
        {save.error && (
          <Notification type="error" title="保存できませんでした" headingLevel={3}>
            <p>{save.error}</p>
          </Notification>
        )}
        <TextField
          label="キーワード"
          required
          value={values.keyword}
          onChange={(e) => set('keyword', e.target.value)}
          error={save.fieldErrors.keyword}
          autoComplete="off"
        />
        <RadioGroup
          label="一致方法"
          name="matchType"
          inline
          value={values.matchType}
          onChange={(v) => set('matchType', v as AutoReplyDraft['matchType'])}
          error={save.fieldErrors.matchType}
          options={[
            { value: 'exact', label: '完全一致' },
            { value: 'contains', label: '包含（キーワードを含む）' },
          ]}
        />
        <RadioGroup
          label="返信方法"
          name="mode"
          value={values.mode}
          onChange={(v) => set('mode', v as ReplyMode)}
          error={save.fieldErrors.mode}
          options={MODE_OPTIONS}
        />
        {values.mode === 'template' &&
          (templates.length === 0 ? (
            <Notification type="warning" title="テンプレートがありません" headingLevel={3} announce="none">
              <p>
                先に <Link href={'/admin/templates' as Href}>テンプレート</Link> で作成してください。
              </p>
            </Notification>
          ) : (
            <Select
              label="テンプレート"
              required
              placeholder="選択してください"
              hint="保存すると、テンプレートの今の本文を写して返信に使います。"
              options={templates.map((t) => ({ value: t.id, label: `${t.messageType.toUpperCase()} — ${t.name}` }))}
              value={values.templateId}
              onChange={(e) => set('templateId', e.target.value)}
              error={save.fieldErrors.templateId}
            />
          ))}
        {values.mode === 'text' && (
          <Textarea
            label="返信するテキスト"
            required
            rows={4}
            value={values.text}
            onChange={(e) => set('text', e.target.value)}
            error={save.fieldErrors.text}
          />
        )}
        {values.mode === 'flex' && (
          <Textarea
            label="Flex メッセージ（JSON）"
            required
            hint="LINE の Flex メッセージの JSON をオブジェクトで書きます。"
            rows={8}
            className="lc-an-json"
            spellCheck={false}
            value={values.flexJson}
            onChange={(e) => set('flexJson', e.target.value)}
            error={save.fieldErrors.flexJson}
          />
        )}
        {values.mode === 'image' && (
          <div className="lc-an-form">
            <TextField
              label="画像の URL"
              required
              type="url"
              inputMode="url"
              hint="https:// で始まる JPEG か PNG の URL。"
              value={values.imageUrl}
              onChange={(e) => set('imageUrl', e.target.value)}
              error={save.fieldErrors.imageUrl}
            />
            <TextField
              label="プレビュー画像の URL"
              type="url"
              inputMode="url"
              hint="任意。空なら画像の URL と同じものを使います。"
              value={values.previewUrl}
              onChange={(e) => set('previewUrl', e.target.value)}
              error={save.fieldErrors.previewUrl}
            />
          </div>
        )}
        <RadioGroup
          label="適用するアカウント"
          name="scope"
          value={values.scope}
          onChange={(v) => set('scope', v as AutoReplyDraft['scope'])}
          error={save.fieldErrors.scope}
          options={[
            {
              value: 'account',
              label: editing ? 'このルールのアカウントだけ' : accountName ? `このアカウントだけ（${accountName}）` : 'このアカウントだけ',
              disabled: !accountName && !editing,
            },
            { value: 'all', label: '全アカウント共通' },
          ]}
        />
        <Checkbox label="有効にする" checked={values.isActive} onChange={(e) => set('isActive', e.target.checked)} />
      </form>
    </Dialog>
  );
}
