import { StatusBadge, type BadgeTone } from '../feedback';

export type ChatStatus = 'unread' | 'in_progress' | 'resolved';

const chatLabel: Record<ChatStatus, { label: string; tone: BadgeTone }> = {
  unread: { label: '未読', tone: 'danger' },
  in_progress: { label: '対応中', tone: 'warning' },
  resolved: { label: '解決済', tone: 'success' },
};

const markLabel: Record<ChatStatus, { label: string; tone: BadgeTone }> = {
  unread: { label: '未対応', tone: 'danger' },
  in_progress: { label: '対応中', tone: 'warning' },
  resolved: { label: '対応済み', tone: 'neutral' },
};

export function asChatStatus(value: string | null | undefined): ChatStatus {
  return value === 'unread' || value === 'in_progress' ? value : 'resolved';
}

/** 個別チャットの状態（未読・対応中・解決済）。`mark` は友だち一覧の対応マーク（未対応・対応中・対応済み） */
export function ChatStatusBadge({ status, variant = 'chat' }: { status: string | null | undefined; variant?: 'chat' | 'mark' }) {
  const entry = (variant === 'mark' ? markLabel : chatLabel)[asChatStatus(status)];
  return <StatusBadge tone={entry.tone}>{entry.label}</StatusBadge>;
}

export function chatStatusLabel(status: string | null | undefined): string {
  return chatLabel[asChatStatus(status)].label;
}
