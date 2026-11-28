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
  /** Short heading of the message. */
  title: ReactNode;
  children?: ReactNode;
  /** Buttons or links under the message. */
  actions?: ReactNode;
  /**
   * How the message is announced.
   * - `auto` (default): errors use `role="alert"` (read at once),
   *   the rest `role="status"` (read when the screen reader is idle).
   * - `none`: no live region, for messages that are there on page load.
   */
  announce?: 'auto' | 'none';
  /** Heading level of the title. Defaults to 2. */
  headingLevel?: 2 | 3 | 4;
  /** Shows a 「閉じる」 button. */
  onDismiss?: () => void;
  className?: string;
}

/**
 * DADS notification banner (color-chip style). The type is given by the
 * icon and a hidden prefix such as 「エラー：」, never by color alone.
 */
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
  /** The status in words (「送信完了」「要確認」). Required: color is never the only signal. */
  children: ReactNode;
  /** Override the icon for the tone. */
  icon?: IconName;
  className?: string;
}

/** Status label: text plus an icon, on a tinted chip (DADS chip label, filled-1). */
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
  /** e.g. a 「新規作成」 button. */
  action?: ReactNode;
  icon?: IconName;
  headingLevel?: 2 | 3 | 4;
  className?: string;
}

/** Nothing to show yet, with what to do next. */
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
  /** What is loading, e.g. 「友だちを読み込み中」. */
  label?: string;
  /** Placeholder lines instead of the spinner, for card bodies and lists. */
  skeletonLines?: number;
  className?: string;
}

/** Loading indicator in a polite live region. */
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
  /** What failed and what to try. Never a raw exception message. */
  description?: ReactNode;
  /** e.g. a 「再読み込み」 button calling `useRouter().refresh()`. */
  action?: ReactNode;
  headingLevel?: 2 | 3 | 4;
  className?: string;
}

/** Loading failed. Announced at once with `role="alert"`. */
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
