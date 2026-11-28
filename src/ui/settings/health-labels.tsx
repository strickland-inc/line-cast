import { StatusBadge, type BadgeTone } from '../feedback';
import type { IconName } from '../Icon';

const RISK: Record<string, { label: string; tone: BadgeTone; icon: IconName }> = {
  normal: { label: '正常', tone: 'success', icon: 'check' },
  warning: { label: '警告', tone: 'warning', icon: 'warning' },
  danger: { label: '危険', tone: 'danger', icon: 'error' },
};

/** BAN risk as text plus icon (never color alone). */
export function RiskBadge({ level }: { level: string }) {
  const risk = RISK[level] ?? { label: level, tone: 'neutral' as const, icon: 'dot' as const };
  return (
    <StatusBadge tone={risk.tone} icon={risk.icon}>
      リスク：{risk.label}
    </StatusBadge>
  );
}

const MIGRATION: Record<string, { label: string; tone: BadgeTone; icon: IconName }> = {
  pending: { label: '待機中', tone: 'neutral', icon: 'clock' },
  in_progress: { label: '移行中', tone: 'info', icon: 'clock' },
  completed: { label: '完了', tone: 'success', icon: 'check' },
  failed: { label: '失敗', tone: 'danger', icon: 'error' },
};

export function MigrationStatusBadge({ status }: { status: string }) {
  const s = MIGRATION[status] ?? { label: status, tone: 'neutral' as const, icon: 'dot' as const };
  return (
    <StatusBadge tone={s.tone} icon={s.icon}>
      {s.label}
    </StatusBadge>
  );
}

export function riskLabel(level: string): string {
  return RISK[level]?.label ?? level;
}
