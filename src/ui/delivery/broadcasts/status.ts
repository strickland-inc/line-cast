import type { BadgeTone } from '../../feedback';
import type { IconName } from '../../Icon';

export interface BroadcastStatusInput {
  status: 'draft' | 'scheduled' | 'sending' | 'sent';
  lastError: string | null;
  failedAccountIds: string[] | null;
}

export interface BroadcastStatusLabel {
  label: string;
  tone: BadgeTone;
  icon?: IconName;
}

export function broadcastStatus(b: BroadcastStatusInput): BroadcastStatusLabel {
  if (b.status === 'sent' && (b.lastError || (b.failedAccountIds?.length ?? 0) > 0)) return { label: '要確認', tone: 'warning' };
  if (b.status === 'sending' && b.lastError) return { label: '送信中・要確認', tone: 'warning' };
  switch (b.status) {
    case 'draft':
      return { label: '下書き', tone: 'neutral' };
    case 'scheduled':
      return { label: '予約済み', tone: 'info', icon: 'clock' };
    case 'sending':
      return { label: '送信中', tone: 'info', icon: 'refresh' };
    case 'sent':
      return { label: '送信完了', tone: 'success' };
  }
}

export interface BroadcastTargetInput {
  targetType: 'all' | 'tag' | 'segment' | 'multi-account-dedup';
  targetTagId: string | null;
  targetTagName?: string | null;
}

export function targetLabel(b: BroadcastTargetInput): string {
  if (b.targetType === 'multi-account-dedup') return '複数アカウント重複除外';
  if (b.targetType === 'segment') return 'セグメント';
  if (b.targetType === 'tag') return `タグ: ${b.targetTagName ?? '（削除されたタグ）'}`;
  return '全員';
}
