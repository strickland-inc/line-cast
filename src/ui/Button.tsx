import { Link } from '@void/react';
import type { ButtonHTMLAttributes, MouseEvent, ReactNode, Ref } from 'react';
import type { Href } from 'void/routes';
import { cx } from './cx';
import { Icon, type IconName } from './Icon';
import { VisuallyHidden } from './VisuallyHidden';

export type ButtonVariant = 'primary' | 'secondary' | 'tertiary' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

interface CommonProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  iconEnd?: IconName;
  fullWidth?: boolean;
  children: ReactNode;
}

export interface ButtonProps extends CommonProps, Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  loading?: boolean;
  loadingText?: string;
  ref?: Ref<HTMLButtonElement>;
}

function buttonClass(variant: ButtonVariant, size: ButtonSize, fullWidth?: boolean, extra?: string) {
  return cx('lc-button', `lc-button--${variant}`, `lc-button--${size}`, fullWidth && 'lc-button--full', extra);
}

function Content({ icon, iconEnd, children, loading }: CommonProps & { loading?: boolean }) {
  return (
    <>
      {loading ? (
        <span className="lc-spinner lc-spinner--inline" aria-hidden="true" />
      ) : (
        icon && <Icon name={icon} size={20} className="lc-button__icon" />
      )}
      <span className="lc-button__label">{children}</span>
      {iconEnd && <Icon name={iconEnd} size={20} className="lc-button__icon" />}
    </>
  );
}

export function Button({
  variant = 'primary',
  size = 'md',
  icon,
  iconEnd,
  fullWidth,
  loading = false,
  loadingText = '処理中',
  type = 'button',
  className,
  disabled,
  onClick,
  children,
  ...rest
}: ButtonProps) {
  const inert = loading || disabled;
  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (loading) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  };
  return (
    <button
      type={type}
      className={buttonClass(variant, size, fullWidth, className)}
      disabled={disabled && !loading ? true : undefined}
      aria-disabled={inert ? true : undefined}
      aria-busy={loading ? true : undefined}
      onClick={handleClick}
      {...rest}
    >
      <Content icon={icon} iconEnd={iconEnd} loading={loading}>
        {children}
        {loading && <VisuallyHidden>（{loadingText}）</VisuallyHidden>}
      </Content>
    </button>
  );
}

export interface LinkButtonProps extends CommonProps {
  href: Href;
  reloadDocument?: boolean;
  prefetch?: boolean;
  id?: string;
  className?: string;
  target?: string;
  rel?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
}

export function LinkButton({
  variant = 'secondary',
  size = 'md',
  icon,
  iconEnd,
  fullWidth,
  className,
  href,
  reloadDocument,
  children,
  ...rest
}: LinkButtonProps) {
  return (
    <Link
      href={href}
      reloadDocument={reloadDocument}
      className={buttonClass(variant, size, fullWidth, className)}
      {...rest}
    >
      <Content icon={icon} iconEnd={iconEnd}>
        {children}
      </Content>
    </Link>
  );
}
