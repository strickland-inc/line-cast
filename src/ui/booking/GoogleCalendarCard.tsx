import { useForm } from '@void/react';
import { Button } from '../Button';
import { Card } from '../layout';
import { Notification, StatusBadge } from '../feedback';
import { TextField } from '../form';
import { ActionForm } from './ActionForm';
import { CopyField } from './CopyField';
import { formatJstDateTime } from './format';
import { renderFormError } from './page-action';
import type { GoogleView } from './staff-model';

export interface GoogleCalendarCardProps {
  staffId: string;
  staffName: string;
  google: GoogleView;
  /** 連携の解除を確かめるダイアログを開く（実行は親が行い、失敗は親のお知らせに出る） */
  onDisconnect: () => void;
}

const AUTH_LABEL: Record<string, string> = {
  oauth: 'Google アカウントの許可（OAuth）',
  service_account: 'サービスアカウント',
};

/** Google アカウントの許可で接続する。ブラウザの普通のフォーム送信で、サーバーが Google の認可画面へ転送する */
function OAuthConnectForm({ staffId, label }: { staffId: string; label: string }) {
  return (
    <form method="post" action={`/admin/booking/staff/shifts?connectGoogle&staff_id=${encodeURIComponent(staffId)}`}>
      <Button type="submit" icon="external">
        {label}
      </Button>
    </form>
  );
}

function ServiceAccountForm({
  staffId,
  email,
  initialCalendarId,
  reconnect,
}: {
  staffId: string;
  email: string | null;
  initialCalendarId: string;
  reconnect: boolean;
}) {
  const form = useForm('/admin/booking/staff/shifts?connectCalendar', { staff_id: staffId, calendar_id: initialCalendarId } as never, {
    throwOnError: false,
  });
  const data = form.data as unknown as { calendar_id: string };
  const errors = form.errors as Record<string, string | undefined>;
  return (
    <ActionForm form={form} className="lc-bstaff-form" noValidate renderError={renderFormError('接続できませんでした')}>
      <div className="lc-stack lc-stack--sm">
      {email ? (
        <>
          <p>Google カレンダーの「設定と共有」で、次のメールアドレスに「予定の変更」権限を付けて共有してください。</p>
          <CopyField label="共有するメールアドレス" value={email} />
        </>
      ) : null}
      <TextField
        label="Google カレンダー ID"
        name="calendar_id"
        required
        hint="Google カレンダーの「設定と共有」の「カレンダーの統合」にあります。例: example@gmail.com、xxx@group.calendar.google.com"
        value={data.calendar_id}
        onChange={(e) => (form.setData as (k: string, v: unknown) => void)('calendar_id', e.target.value)}
        error={errors.calendar_id}
      />
      <div>
        <Button type="submit" loading={form.pending}>
          {reconnect ? '接続し直して確認' : '接続して確認'}
        </Button>
      </div>
      </div>
    </ActionForm>
  );
}

export function GoogleCalendarCard({ staffId, staffName, google, onDisconnect }: GoogleCalendarCardProps) {
  const connection = google.connection;
  const canOAuth = google.oauthReady;
  const canServiceAccount = google.serviceAccount.configured;

  return (
    <Card
      title="Google カレンダー連携"
      actions={
        connection ? <StatusBadge tone="success">接続済み</StatusBadge> : <StatusBadge>未接続</StatusBadge>
      }
    >
      <div className="lc-stack lc-stack--sm">
        <p className="lc-text-muted">予定との重複を防ぎ、確定した予約を Google カレンダーにも登録します。</p>

        {connection && (
          <>
            <dl className="lc-bstaff-facts">
              <div>
                <dt>接続の方法</dt>
                <dd>{AUTH_LABEL[connection.auth_type] ?? connection.auth_type}</dd>
              </div>
              <div>
                <dt>カレンダー</dt>
                <dd>{connection.calendar_id === 'primary' ? 'メインのカレンダー（primary）' : connection.calendar_id}</dd>
              </div>
              <div>
                <dt>最後に確認した日時</dt>
                <dd>{formatJstDateTime(connection.last_verified_at)}</dd>
              </div>
            </dl>
            {connection.last_error && (
              <Notification type="warning" title="前回の確認でエラーがありました" headingLevel={3}>
                <p>{connection.last_error}</p>
              </Notification>
            )}
            <div className="lc-cluster">
              <Button variant="danger" icon="trash" onClick={onDisconnect} aria-label={`${staffName}の Google カレンダー連携を解除`}>
                連携を解除
              </Button>
            </div>
          </>
        )}

        {canOAuth ? (
          <div className="lc-stack lc-stack--sm">
            {!connection && (
              <p>Google アカウント本人の許可で接続します。サービスアカウントのキーやカレンダーの共有は要りません。</p>
            )}
            <OAuthConnectForm staffId={staffId} label={connection ? 'Google アカウントで接続し直す' : 'Google アカウントで接続'} />
          </div>
        ) : canServiceAccount ? (
          <ServiceAccountForm
            key={connection?.calendar_id ?? 'new'}
            staffId={staffId}
            email={google.serviceAccount.email}
            initialCalendarId={connection?.auth_type === 'service_account' ? connection.calendar_id : ''}
            reconnect={Boolean(connection)}
          />
        ) : (
          <div className="lc-stack lc-stack--sm">
            <Notification type="warning" title="接続できません" headingLevel={3}>
              <p>管理者による Google OAuth またはサービスアカウントの設定が必要です。</p>
              {google.oauthBlockedReason && <p>{google.oauthBlockedReason}</p>}
            </Notification>
            <div>
              <Button disabled icon="external">
                Google アカウントで接続
              </Button>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
