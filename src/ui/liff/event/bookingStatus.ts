import type { BadgeTone } from '../../index';

/** 状態の表示。色だけでなく文字でも伝える（StatusBadge が記号を添える） */
export const STATUS_LABEL: Record<string, { text: string; tone: BadgeTone }> = {
  requested: { text: '承認待ち', tone: 'warning' },
  confirmed: { text: '確定', tone: 'success' },
  rejected: { text: '見送り', tone: 'neutral' },
  cancelled: { text: 'キャンセル', tone: 'neutral' },
  expired: { text: '期限切れ', tone: 'neutral' },
  attended: { text: '参加済', tone: 'info' },
  no_show: { text: '不参加', tone: 'danger' },
};

export function statusOf(status: string): { text: string; tone: BadgeTone } {
  return STATUS_LABEL[status] ?? { text: status, tone: 'neutral' };
}
