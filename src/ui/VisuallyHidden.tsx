import type { ElementType, ReactNode } from 'react';

export interface VisuallyHiddenProps {
  children: ReactNode;
  as?: ElementType;
  id?: string;
}

export function VisuallyHidden({ children, as: Tag = 'span', id }: VisuallyHiddenProps) {
  return (
    <Tag className="lc-visually-hidden" id={id}>
      {children}
    </Tag>
  );
}

export interface SkipLinkProps {
  targetId?: string;
  children?: ReactNode;
}

export function SkipLink({ targetId = 'main', children = '本文へ移動' }: SkipLinkProps) {
  return (
    <a className="lc-skip-link" href={`#${targetId}`}>
      {children}
    </a>
  );
}
