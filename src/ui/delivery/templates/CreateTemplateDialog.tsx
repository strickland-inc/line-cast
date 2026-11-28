// 「新規テンプレート」のダイアログ。名前、カテゴリ、種類と本文を入れて作成し、詳細を開く。
import { useEffect, useState } from 'react';
import { Button } from '../../Button';
import { Dialog } from '../../Dialog';
import { Notification } from '../../feedback';
import { TextField } from '../../form';
import { MessageEditor, type MessageValue } from '../MessageEditor';
import { validateMessageContent } from '../messages';
import { imageUploader, type useRunAction } from '../useRunAction';
import type { TemplateFilter } from './filters';

type Run = ReturnType<typeof useRunAction>['run'];

export interface CreateTemplateDialogProps {
  open: boolean;
  onClose: () => void;
  run: Run;
  pending: boolean;
  error: string | null;
  filter: TemplateFilter;
}

const EMPTY: MessageValue = { type: 'text', content: '' };

export function CreateTemplateDialog({ open, onClose, run, pending, error, filter }: CreateTemplateDialogProps) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('general');
  const [message, setMessage] = useState<MessageValue>(EMPTY);
  const [errors, setErrors] = useState<{ name?: string; content?: string }>({});

  useEffect(() => {
    if (open) {
      setName('');
      setCategory('general');
      setMessage(EMPTY);
      setErrors({});
    }
  }, [open]);

  const submit = async () => {
    const next: typeof errors = {};
    if (!name.trim()) next.name = 'テンプレート名を入力してください。';
    else if (name.trim().length > 100) next.name = 'テンプレート名は 100 字以内にしてください。';
    const problem = validateMessageContent(message.type, message.content);
    if (problem) next.content = problem;
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    await run('create', '/admin/templates?create', {
      data: { name: name.trim(), category: category.trim() || 'general', messageType: message.type, messageContent: message.content, filter },
    });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title="新規テンプレート"
      description="自動返信、オートメーション、シナリオのステップから選んで使えます。"
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            キャンセル
          </Button>
          <Button onClick={submit} loading={pending}>
            作成する
          </Button>
        </>
      }
    >
      <form
        className="lc-stack lc-stack--sm"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {error && (
          <Notification type="error" title="作成できませんでした" headingLevel={3}>
            <p>{error}</p>
          </Notification>
        )}
        <TextField label="テンプレート名" required maxLength={100} value={name} error={errors.name} onChange={(e) => setName(e.target.value)} />
        <TextField
          label="カテゴリ"
          hint="自由に入力できます。決めないときは general のままにします。"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        />
        <MessageEditor
          name="template-create-type"
          types={['text', 'image', 'flex', 'carousel']}
          value={message}
          onChange={setMessage}
          error={errors.content}
          onUploadImage={imageUploader(run, '/admin/templates?uploadImage')}
        />
      </form>
    </Dialog>
  );
}
