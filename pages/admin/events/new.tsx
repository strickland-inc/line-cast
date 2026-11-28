// /admin/events/new。イベントの概要を入れて作成する。予約枠と公開設定は、作成のあとの編集画面で設定する。
import '../../../src/styles/pages/booking.css';
import { useState } from 'react';
import { Button, LinkButton, Notification, PageHeader } from '../../../src/ui';
import { NoAccountState, PageNoticeBanner, usePageAction } from '../../../src/ui/booking';
import { EventOverviewFields } from '../../../src/ui/booking/EventFields';
import { draftFromEvent, validateDraft, type DraftErrors, type EventDraft } from '../../../src/ui/booking/event-model';
import type { Props } from './new.server';

function CreateForm({ account, accounts }: { account: NonNullable<Props['account']>; accounts: Props['accounts'] }) {
  const [draft, setDraft] = useState<EventDraft>(() => draftFromEvent(null, account.id));
  const [errors, setErrors] = useState<DraftErrors>({});
  const page = usePageAction();
  const set = <K extends keyof EventDraft>(key: K, value: EventDraft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  return (
    <form
      className="lc-stack"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        const found = validateDraft(draft);
        setErrors(found);
        if (Object.keys(found).length > 0) {
          page.setNotice({ type: 'error', text: '入力に誤りがあります。各欄の下の文を確かめてください。' });
          return;
        }
        await page.run('create', '/admin/events/new?create', { data: { ...draft } });
      }}
    >
      <PageNoticeBanner notice={page.notice} onDismiss={page.clearNotice} />
      <Notification type="info" title="予約枠と公開設定は、作成のあとに設定します" announce="none">
        <p>作成すると編集画面に移ります。イベントは「下書き」で作られ、公開するまで友だちには見えません。</p>
      </Notification>
      <EventOverviewFields draft={draft} errors={errors} set={set} accounts={accounts} currentAccountId={account.id} />
      <div className="lc-cluster lc-cluster--sm">
        <Button type="submit" loading={page.pending === 'create'}>
          イベントを作成
        </Button>
        <LinkButton variant="tertiary" href="/admin/events">
          キャンセル
        </LinkButton>
      </div>
    </form>
  );
}

export default function NewEventPage({ account, accounts }: Props) {
  return (
    <div className="lc-stack">
      <PageHeader
        title="新しいイベント"
        breadcrumbs={[{ label: 'イベント予約', href: '/admin/events' }, { label: '新しいイベント' }]}
        meta={account ? `対象のアカウント: ${account.name}` : undefined}
      />
      {account ? <CreateForm account={account} accounts={accounts} /> : <NoAccountState what="イベント" />}
    </div>
  );
}
