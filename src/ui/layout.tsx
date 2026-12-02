import { Link } from '@void/react';
import { useId, type ReactNode } from 'react';
import type { Href } from 'void/routes';
import { cx } from './cx';

export interface Crumb {
  label: string;
  href?: Href;
}

export interface BreadcrumbsProps {
  items: Crumb[];
}

export function Breadcrumbs({ items }: BreadcrumbsProps) {
  return (
    <nav className="lc-breadcrumbs" aria-label="現在位置">
      <ol className="lc-breadcrumbs__list">
        {items.map((item, i) => {
          const last = i === items.length - 1;
          return (
            <li key={`${item.label}-${i}`} className="lc-breadcrumbs__item">
              {last || !item.href ? (
                <span aria-current={last ? 'page' : undefined}>{item.label}</span>
              ) : (
                <Link href={item.href}>{item.label}</Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export interface PageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  breadcrumbs?: Crumb[];
  meta?: ReactNode;
}

export function PageHeader({ title, description, actions, breadcrumbs, meta }: PageHeaderProps) {
  return (
    <header className="lc-page-header">
      {breadcrumbs && breadcrumbs.length > 0 && <Breadcrumbs items={breadcrumbs} />}
      <div className="lc-page-header__row">
        <div className="lc-page-header__text">
          <h1 className="lc-page-header__title">{title}</h1>
          {description && <p className="lc-page-header__description">{description}</p>}
          {meta && <div className="lc-page-header__meta">{meta}</div>}
        </div>
        {actions && <div className="lc-page-header__actions">{actions}</div>}
      </div>
    </header>
  );
}

export interface CardProps {
  title?: ReactNode;
  headingLevel?: 2 | 3 | 4;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function Card({ title, headingLevel = 2, actions, children, className }: CardProps) {
  const id = `card${useId()}`;
  const Heading = `h${headingLevel}` as const;
  return (
    <section className={cx('lc-card', className)} aria-labelledby={title ? id : undefined}>
      {(title || actions) && (
        <div className="lc-card__header">
          {title && (
            <Heading className="lc-card__title" id={id}>
              {title}
            </Heading>
          )}
          {actions && <div className="lc-card__actions">{actions}</div>}
        </div>
      )}
      <div className="lc-card__body">{children}</div>
    </section>
  );
}

export interface StatCardProps {
  label: ReactNode;
  value: ReactNode;
  unit?: ReactNode;
  note?: ReactNode;
  alert?: boolean;
  link?: { href: Href; label: string };
  className?: string;
}

export function StatCard({ label, value, unit, note, alert, link, className }: StatCardProps) {
  return (
    <div className={cx('lc-stat', alert && 'lc-stat--alert', className)}>
      <dl className="lc-stat__list">
        <dt className="lc-stat__label">{label}</dt>
        <dd className="lc-stat__value">
          <span className="lc-stat__number">{value}</span>
          {unit && <span className="lc-stat__unit">{unit}</span>}
          {alert && <span className="lc-stat__flag">要確認</span>}
        </dd>
        {note && <dd className="lc-stat__note">{note}</dd>}
      </dl>
      {link && (
        <Link className="lc-stat__link" href={link.href}>
          {link.label}
        </Link>
      )}
    </div>
  );
}

export interface ChatBubbleProps {
  direction: 'in' | 'out';
  children: ReactNode;
  dateTime?: string;
  timeLabel?: string;
  sender?: string;
  status?: ReactNode;
}

export function ChatBubble({ direction, children, dateTime, timeLabel, sender, status }: ChatBubbleProps) {
  const who = sender ?? (direction === 'in' ? '友だち' : '送信');
  return (
    <div className={cx('lc-bubble', `lc-bubble--${direction}`)}>
      <div className="lc-bubble__body">
        <span className="lc-visually-hidden">{who}：</span>
        {children}
      </div>
      {(timeLabel || status) && (
        <p className="lc-bubble__meta">
          {timeLabel && <time dateTime={dateTime}>{timeLabel}</time>}
          {status && <span className="lc-bubble__status">{status}</span>}
        </p>
      )}
    </div>
  );
}
