// /admin/rich-menus/new。テンプレートを選んで下書きを作り、編集へ移る。
import '../../../src/styles/pages/delivery.css';
import { useState } from 'react';
import type { Href } from 'void/routes';
import { Button, Card, Checkbox, LinkButton, Notification, PageHeader, RadioGroup, TextField } from '../../../src/ui';
import { AccountScope, ActionFeedback, useRunAction } from '../../../src/ui/delivery';
import { IMAGE_DIMENSIONS } from '../../../src/ui/delivery/rich-menus/geometry';
import { CHAT_BAR_MAX, NAME_MAX } from '../../../src/ui/delivery/rich-menus/model';
import { TemplatePreview } from '../../../src/ui/delivery/rich-menus/TemplatePreview';
import { TEMPLATES } from '../../../src/ui/delivery/rich-menus/templates';
import type { Props } from './new.server';

export default function NewRichMenuPage({ account, accountId }: Props) {
  const { pending, error, run, clear } = useRunAction();
  const [name, setName] = useState('');
  const [chatBarText, setChatBarText] = useState('メニュー');
  const [selected, setSelected] = useState(true);
  const [templateKey, setTemplateKey] = useState(TEMPLATES[0]!.key);
  const [errors, setErrors] = useState<{ name?: string; chatBarText?: string }>({});

  const submit = async () => {
    const next: typeof errors = {};
    if (!name.trim()) next.name = 'メニュー名を入力してください。';
    else if (name.trim().length > NAME_MAX) next.name = `メニュー名は ${NAME_MAX} 字以内にしてください。`;
    if (!chatBarText) next.chatBarText = 'トーク画面下の文言を入力してください。';
    else if (chatBarText.length > CHAT_BAR_MAX) next.chatBarText = `トーク画面下の文言は ${CHAT_BAR_MAX} 字以内にしてください。`;
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    await run('create', '/admin/rich-menus/new?create', { data: { name: name.trim(), chatBarText, selected, templateKey } });
  };

  return (
    <div className="lc-stack">
      <PageHeader
        title="リッチメニューの新規作成"
        description="領域の動作や画像は、次の編集画面で決めます。"
        meta={account ? undefined : <AccountScope account={null} />}
        breadcrumbs={[{ label: 'リッチメニュー', href: '/admin/rich-menus' as Href }, { label: '新規作成' }]}
      />
      <ActionFeedback error={error} notice={null} onDismiss={clear} errorTitle="作成できませんでした" />
      {!accountId && (
        <Notification type="warning" title="アカウントを選択してください" announce="none">
          <p>サイドバーで LINE アカウントを選ぶと、作成できます。</p>
        </Notification>
      )}
      <form
        className="lc-stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Card title="メニューの設定">
          <div className="lc-stack lc-stack--sm">
            <TextField label="メニュー名" required hint="管理画面だけで使う名前です。友だちには見えません。" value={name} maxLength={NAME_MAX} error={errors.name} onChange={(e) => setName(e.target.value)} />
            <TextField label="トーク画面下の文言" required hint={`${CHAT_BAR_MAX} 字までです。メニューを開閉するバーに出ます。`} value={chatBarText} maxLength={CHAT_BAR_MAX} error={errors.chatBarText} onChange={(e) => setChatBarText(e.target.value)} />
            <Checkbox label="トークを開いたときにメニューを表示する" checked={selected} onChange={(e) => setSelected(e.target.checked)} />
          </div>
        </Card>
        <Card title="初期テンプレート">
          <RadioGroup
            label="レイアウトを選んでください"
            name="rm-template"
            required
            value={templateKey}
            onChange={setTemplateKey}
            options={TEMPLATES.map((t) => ({
              value: t.key,
              label: (
                <span className="lc-rm-template">
                  <TemplatePreview template={t} />
                  <span>{t.label}</span>
                </span>
              ),
              hint: `${t.description}（${IMAGE_DIMENSIONS[t.size].width}×${IMAGE_DIMENSIONS[t.size].height}、領域 ${t.areas.length} 個）`,
            }))}
          />
        </Card>
        <div className="lc-delivery-actions">
          <Button type="submit" loading={pending === 'create'} disabled={!accountId}>作成して編集へ</Button>
          <LinkButton href={'/admin/rich-menus' as Href} variant="secondary">一覧へ戻る</LinkButton>
        </div>
      </form>
    </div>
  );
}
