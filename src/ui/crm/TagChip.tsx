import type { ReactNode } from 'react';
import { cx } from '../cx';

export interface TagChipProps {
  name: string;
  color?: string | null;
  action?: ReactNode;
  className?: string;
}

const HEX = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;

export function TagChip({ name, color, action, className }: TagChipProps) {
  const swatch = color && HEX.test(color) ? color : undefined;
  return (
    <span className={cx('lc-crm-tag', className)}>
      <span className="lc-crm-tag__swatch" aria-hidden="true" style={swatch ? { backgroundColor: swatch } : undefined} />
      <span className="lc-crm-tag__name">{name}</span>
      {action}
    </span>
  );
}
