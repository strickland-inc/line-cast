// /admin/booking/staff/shifts。スタッフ1人の毎週の受付時間、Google カレンダー連携、日付別の応急枠。
import '../../../../src/styles/pages/booking.css';
import '../../../../src/styles/pages/booking-staff.css';
import { useState } from 'react';
import type { Href } from 'void/routes';
import { LinkButton } from '../../../../src/ui/Button';
import { ConfirmDialog } from '../../../../src/ui/Dialog';
import { EmptyState, ErrorState, Notification } from '../../../../src/ui/feedback';
import { Card, PageHeader } from '../../../../src/ui/layout';
import { GoogleCalendarCard } from '../../../../src/ui/booking/GoogleCalendarCard';
import { NoAccountState } from '../../../../src/ui/booking/NoAccountState';
import { PageNoticeBanner, usePageAction } from '../../../../src/ui/booking/page-action';
import { ShiftList } from '../../../../src/ui/booking/ShiftList';
import type { ShiftRow } from '../../../../src/ui/booking/staff-model';
import { WeeklyHoursForm } from '../../../../src/ui/booking/WeeklyHoursForm';
import type { Props } from './shifts.server';

const STAFF: Href = '/admin/booking/staff' as Href;
const BASE = '/admin/booking/staff/shifts';

/** Google から戻ったときの結果。色だけでなく、見出しの文でも伝える */
function GoogleResultNotice({ result, onDismiss }: { result: Props['googleResult']; onDismiss: () => void }) {
  if (result === 'connected') {
    return (
      <Notification type="success" title="Google カレンダーに接続しました" onDismiss={onDismiss}>
        <p>予定のある時間は、予約枠から自動で除外されます。</p>
      </Notification>
    );
  }
  if (result === 'denied') {
    return (
      <Notification type="error" title="Google カレンダーへのアクセスが許可されませんでした" onDismiss={onDismiss}>
        <p>接続するには、Google の画面でアクセスを許可してください。</p>
      </Notification>
    );
  }
  if (result === 'error') {
    return (
      <Notification type="error" title="Google カレンダーに接続できませんでした" onDismiss={onDismiss}>
        <p>もう一度お試しください。続けて失敗するときは、管理者に連絡してください。</p>
      </Notification>
    );
  }
  return null;
}

function Content(props: Props & { onResultDone: () => void }) {
  const page = usePageAction();
  const [disconnecting, setDisconnecting] = useState(false);
  const [deleting, setDeleting] = useState<ShiftRow | null>(null);
  if (props.status !== 'ok') return null;
  const { staffMember, google, shifts, shiftsTotal, today, hasWorkingHours } = props;
  const run = (key: string, action: string, data: Record<string, unknown>, success: string) => {
    props.onResultDone();
    return page.run(key, `${BASE}?${action}`, { data, success });
  };

  return (
    <>
      <PageNoticeBanner notice={page.notice} onDismiss={page.clearNotice} />
      {!hasWorkingHours && (
        <Notification type="warning" title="受付時間がまだ保存されていません">
          <p>下の内容を確かめて「受付時間を保存」を押すまで、このスタッフの予約枠は表示されません。</p>
        </Notification>
      )}
      <Card title="毎週の受付時間">
        <WeeklyHoursForm key={`${props.account.id}:${staffMember.id}`} staffId={staffMember.id} weekly={props.weekly} />
      </Card>
      <GoogleCalendarCard
        key={`${props.account.id}:${staffMember.id}:google`}
        staffId={staffMember.id}
        staffName={staffMember.display_name}
        google={google}
        onDisconnect={() => setDisconnecting(true)}
      />
      <Card title={`日付別の応急枠（今日以降 ${shiftsTotal}件）`}>
        <div className="lc-stack lc-stack--sm">
          <p className="lc-text-muted">
            以前に作った、特定の日だけの受付時間です。同じ日付では、毎週の受付時間よりこちらが優先されます。画面からは削除だけできます。
          </p>
          <ShiftList shifts={shifts} today={today} onDelete={setDeleting} />
          {shiftsTotal > shifts.length && (
            <p className="lc-text-muted">日付が近い順に、先頭の{shifts.length}件を表示しています。</p>
          )}
        </div>
      </Card>

      <ConfirmDialog
        open={disconnecting}
        title="Google カレンダーの連携を解除しますか？"
        confirmLabel="連携を解除する"
        danger
        pending={page.pending === 'disconnect'}
        onCancel={() => setDisconnecting(false)}
        onConfirm={async () => {
          await run('disconnect', 'disconnectGoogle', { staff_id: staffMember.id }, 'Google カレンダーの連携を解除しました');
          setDisconnecting(false);
        }}
      >
        <p>予定との重複の確認と、予約の Google カレンダーへの登録が止まります。</p>
      </ConfirmDialog>
      <ConfirmDialog
        open={deleting !== null}
        title="応急枠を削除しますか？"
        confirmLabel="削除する"
        danger
        pending={page.pending === 'delete'}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          await run('delete', 'deleteShift', { staff_id: staffMember.id, shift_id: deleting.id }, '応急枠を削除しました');
          setDeleting(null);
        }}
      >
        <p>
          {deleting?.work_date} の {deleting?.start_time}〜{deleting?.end_time}だけに設定された予約枠を削除します。
        </p>
      </ConfirmDialog>
    </>
  );
}

function StateBody({ props }: { props: Props }) {
  switch (props.status) {
    case 'no-account':
      return <NoAccountState what="スタッフ" />;
    case 'forbidden':
      return <ErrorState title="このアカウントは操作できません" description="サイドバーで、操作できるアカウントを選んでください。" />;
    case 'no-staff':
      return (
        <EmptyState
          title="対象のスタッフが選ばれていません"
          description="予約のスタッフの一覧から、「シフト」を選んでください。"
          action={<LinkButton href={STAFF}>予約のスタッフへ</LinkButton>}
        />
      );
    case 'not-found':
      return (
        <EmptyState
          title="スタッフが見つかりません"
          description="このアカウントに、指定のスタッフはいません。サイドバーで選んでいるアカウントを確かめるか、スタッフの一覧から開き直してください。"
          action={<LinkButton href={STAFF}>予約のスタッフへ</LinkButton>}
        />
      );
    case 'load-error':
      return <ErrorState title="受付時間を読み込めませんでした" description="しばらくしてから、もう一度お試しください。" />;
    default:
      return null;
  }
}

export default function StaffShiftsPage(props: Props) {
  const [resultShown, setResultShown] = useState(true);
  const name = props.status === 'ok' ? props.staffMember.display_name : null;
  return (
    <div className="lc-stack">
      <PageHeader
        title="受付時間とカレンダー連携"
        breadcrumbs={[{ label: '予約のスタッフ', href: STAFF }, { label: '受付時間' }]}
        description={
          name
            ? `「${name}」の予約を受け付ける時間と、Google カレンダーとの連携を設定します。`
            : 'スタッフの予約を受け付ける時間と、Google カレンダーとの連携を設定します。'
        }
        meta={props.account ? `対象のアカウント: ${props.account.name}` : undefined}
      />
      {resultShown && <GoogleResultNotice result={props.googleResult} onDismiss={() => setResultShown(false)} />}
      {props.status === 'ok' ? <Content {...props} onResultDone={() => setResultShown(false)} /> : <StateBody props={props} />}
    </div>
  );
}
