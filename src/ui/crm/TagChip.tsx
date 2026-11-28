import type { ReactNode } from 'react';
import { cx } from '../cx';

export interface TagChipProps {
  name: string;
  /** Tag color from the database (`#RRGGBB`). Shown only as a swatch; the name carries the meaning. */
  color?: string | null;
  /** e.g. a 「外す」 button. */
  action?: ReactNode;
  className?: string;
}

const HEX = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;

/** タグの名前と色の印。色は印だけに使い、文字は本文の色で書く（色だけで区別させない） */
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
