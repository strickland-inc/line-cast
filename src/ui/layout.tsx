import { Link } from '@void/react';
import { useId, type ReactNode } from 'react';
import type { Href } from 'void/routes';
import { cx } from './cx';

export interface Crumb {
  label: string;
  /** Omit on the last item (the current page). */
  href?: Href;
}

export interface BreadcrumbsProps {
  items: Crumb[];
}

/** DADS breadcrumb: ordered list, the current page marked with `aria-current`. */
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
  /** The page's only `<h1>`. Write it as a noun phrase (体言止め). */
  title: ReactNode;
  description?: ReactNode;
  /** Primary actions of the page, e.g. 「新規配信」. */
  actions?: ReactNode;
  breadcrumbs?: Crumb[];
  /** Extra line under the description, e.g. the account the page shows. */
  meta?: ReactNode;
}

/** Title block of a screen: breadcrumbs, one `<h1>`, description and actions. */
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
  /** Heading level of the title. Defaults to 2 (directly under the page h1). */
  headingLevel?: 2 | 3 | 4;
  /** Links or buttons on the right of the title (「すべて見る」). */
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** A titled section on a white surface with a border. */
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
  /** Unit after the value, e.g. 「人」「件」. */
  unit?: ReactNode;
  /** Change, written out in words (「前日比 +12」), not only as a color or arrow. */
  note?: ReactNode;
  /** Mark the value as needing attention (red text plus 「要確認」). */
  alert?: boolean;
  /** Link under the number, e.g. 「一覧へ」. */
  link?: { href: Href; label: string };
  className?: string;
}

/** A number with its label (DADS: label as `<dt>`, value as `<dd>`). */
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
  /** `in`: from the friend. `out`: sent by staff or automation. */
  direction: 'in' | 'out';
  children: ReactNode;
  /** ISO date-time for `<time dateTime>`. */
  dateTime?: string;
  /** Display time, e.g. 「14:05」. */
  timeLabel?: string;
  /** Who sent it, read out before the message (「山田さん」「スタッフ」). */
  sender?: string;
  /** Extra line such as 「既読」 or 「送信失敗」. */
  status?: ReactNode;
}

/** LINE-style message bubble. The sender is written in text, not only implied by side or color. */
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
