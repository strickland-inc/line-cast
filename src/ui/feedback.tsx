import type { ReactNode } from 'react';
import { cx } from './cx';
import { Icon, type IconName } from './Icon';
import { VisuallyHidden } from './VisuallyHidden';

export type Tone = 'info' | 'success' | 'warning' | 'error';

const toneIcon: Record<Tone, IconName> = {
  info: 'info',
  success: 'success',
  warning: 'warning',
  error: 'error',
};

const toneName: Record<Tone, string> = {
  info: 'お知らせ',
  success: '完了',
  warning: '注意',
  error: 'エラー',
};

export interface NotificationProps {
  type?: Tone;
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  announce?: 'auto' | 'none';
  headingLevel?: 2 | 3 | 4;
  onDismiss?: () => void;
  className?: string;
}

export function Notification({
  type = 'info',
  title,
  children,
  actions,
  announce = 'auto',
  headingLevel = 2,
  onDismiss,
  className,
}: NotificationProps) {
  const role = announce === 'none' ? undefined : type === 'error' ? 'alert' : 'status';
  const Heading = `h${headingLevel}` as const;
  return (
    <div className={cx('lc-notice', `lc-notice--${type}`, className)} role={role}>
      <Icon name={toneIcon[type]} size={28} className="lc-notice__icon" />
      <Heading className="lc-notice__title">
        <VisuallyHidden>{toneName[type]}：</VisuallyHidden>
        {title}
      </Heading>
      {onDismiss && (
        <button type="button" className="lc-notice__close" onClick={onDismiss}>
          <Icon name="close" size={24} />
          閉じる
        </button>
      )}
      {children && <div className="lc-notice__body">{children}</div>}
      {actions && <div className="lc-notice__actions">{actions}</div>}
    </div>
  );
}

export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

const badgeIcon: Record<BadgeTone, IconName> = {
  neutral: 'dot',
  info: 'clock',
  success: 'check',
  warning: 'warning',
  danger: 'error',
};

export interface StatusBadgeProps {
  tone?: BadgeTone;
  children: ReactNode;
  icon?: IconName;
  className?: string;
}

export function StatusBadge({ tone = 'neutral', children, icon, className }: StatusBadgeProps) {
  return (
    <span className={cx('lc-badge', `lc-badge--${tone}`, className)}>
      <Icon name={icon ?? badgeIcon[tone]} size={18} className="lc-badge__icon" />
      <span>{children}</span>
    </span>
  );
}

export interface EmptyStateProps {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  icon?: IconName;
  headingLevel?: 2 | 3 | 4;
  className?: string;
}

export function EmptyState({
  title,
  description,
  action,
  icon = 'inbox',
  headingLevel = 2,
  className,
}: EmptyStateProps) {
  const Heading = `h${headingLevel}` as const;
  return (
    <div className={cx('lc-state', 'lc-state--empty', className)}>
      <Icon name={icon} size={40} className="lc-state__icon" />
      <Heading className="lc-state__title">{title}</Heading>
      {description && <p className="lc-state__text">{description}</p>}
      {action && <div className="lc-state__action">{action}</div>}
    </div>
  );
}

export interface LoadingStateProps {
  label?: string;
  skeletonLines?: number;
  className?: string;
}

export function LoadingState({ label = '読み込み中', skeletonLines, className }: LoadingStateProps) {
  return (
    <div className={cx('lc-state', 'lc-state--loading', className)} role="status" aria-live="polite">
      {skeletonLines ? (
        <>
          <div className="lc-skeleton" aria-hidden="true">
            {Array.from({ length: skeletonLines }, (_, i) => (
              <span key={i} className="lc-skeleton__line" />
            ))}
          </div>
          <VisuallyHidden>{label}</VisuallyHidden>
        </>
      ) : (
        <>
          <span className="lc-spinner" aria-hidden="true" />
          <p className="lc-state__text">{label}</p>
        </>
      )}
    </div>
  );
}

export interface ErrorStateProps {
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  headingLevel?: 2 | 3 | 4;
  className?: string;
}

export function ErrorState({
  title = '読み込めませんでした',
  description = 'しばらくしてから、もう一度お試しください。',
  action,
  headingLevel = 2,
  className,
}: ErrorStateProps) {
  const Heading = `h${headingLevel}` as const;
  return (
    <div className={cx('lc-state', 'lc-state--error', className)} role="alert">
      <Icon name="error" size={40} className="lc-state__icon" />
      <Heading className="lc-state__title">
        <VisuallyHidden>エラー：</VisuallyHidden>
        {title}
      </Heading>
      {description && <p className="lc-state__text">{description}</p>}
      {action && <div className="lc-state__action">{action}</div>}
    </div>
  );
}
