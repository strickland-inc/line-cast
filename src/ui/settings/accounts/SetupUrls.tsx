import { CopyField } from '../../booking';

/** LINE Developers に登録する URL（Webhook、LINE Login の Callback、LIFF の Endpoint）。base は Worker の URL */
export function SetupUrls({ base, liffId }: { base: string; liffId?: string | null }) {
  const liffEndpoint = `${base}/?liffId=${encodeURIComponent(liffId || '<LIFF ID>')}`;
  return (
    <div className="lc-stack lc-stack--sm">
      <CopyField label="Webhook URL" value={`${base}/webhook`} hint="Messaging API チャネルの「Webhook URL」に入れ、「Webhook の利用」をオンにします。" />
      <CopyField label="Callback URL" value={`${base}/auth/callback`} hint="LINE Login チャネルの「コールバック URL」に入れます。" />
      <CopyField
        label="LIFF Endpoint URL"
        value={liffEndpoint}
        hint={liffId ? 'LIFF アプリの「エンドポイント URL」に入れます。' : 'LIFF ID を設定したあと、<LIFF ID> を置き換えて LIFF アプリの「エンドポイント URL」に入れます。'}
      />
    </div>
  );
}
