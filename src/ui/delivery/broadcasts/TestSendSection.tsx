// テスト送信。アカウントのテスト送信先へだけ送る。送ったあと10秒は押せない。送信先が無ければアカウント設定へ案内する。
import { Link } from '@void/react';
import { useEffect, useState } from 'react';
import type { Href } from 'void/routes';
import { Button } from '../../Button';
import { useRunAction } from '../useRunAction';

export interface TestSendSectionProps {
  broadcastId: string;
  recipients: Array<{ id: string; displayName: string | null }>;
  cooldownMs?: number;
}

export function TestSendSection({ broadcastId, recipients, cooldownMs = 10_000 }: TestSendSectionProps) {
  const { pending, error, run } = useRunAction();
  const [cooldown, setCooldown] = useState(false);
  const [result, setResult] = useState<{ sent: number; failed: number } | null>(null);

  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => setCooldown(false), cooldownMs);
    return () => clearTimeout(timer);
  }, [cooldown, cooldownMs]);

  const send = async () => {
    setResult(null);
    const res = await run('test-send', '/admin/broadcasts?testSend', { data: { id: broadcastId } });
    const r = res?.result as { kind?: string; sent?: number; failed?: number } | undefined;
    if (res) {
      setResult({ sent: r?.sent ?? 0, failed: r?.failed ?? 0 });
      setCooldown(true);
    }
  };

  if (recipients.length === 0) {
    return (
      <p>
        テスト送信先が設定されていません。<Link href={'/admin/accounts' as Href}>アカウント設定</Link>で登録してください。
      </p>
    );
  }
  return (
    <div className="lc-stack lc-stack--sm">
      <p>
        送信先：{recipients.map((r) => r.displayName ?? '（名前なし）').join('、')}（{recipients.length} 名）
      </p>
      <div>
        <Button variant="secondary" onClick={send} loading={pending === 'test-send'} disabled={cooldown}>
          {cooldown ? '送信済み（10秒後に再送できます）' : 'テスト送信する'}
        </Button>
      </div>
      <p role="status">
        {error ?? (result ? `テスト送信しました（${result.sent} 名に成功${result.failed > 0 ? `、${result.failed} 名に失敗` : ''}）。` : '')}
      </p>
    </div>
  );
}
