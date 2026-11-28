import type { ElementType, ReactNode } from 'react';

export interface VisuallyHiddenProps {
  children: ReactNode;
  /** Element to render. Defaults to `span`. */
  as?: ElementType;
  id?: string;
}

/** Text that screen readers read but that is not drawn on screen. */
export function VisuallyHidden({ children, as: Tag = 'span', id }: VisuallyHiddenProps) {
  return (
    <Tag className="lc-visually-hidden" id={id}>
      {children}
    </Tag>
  );
}

export interface SkipLinkProps {
  /** Id of the element to jump to. Defaults to `main`. */
  targetId?: string;
  children?: ReactNode;
}

/** First focusable element of the page: jumps past the header and menu. */
export function SkipLink({ targetId = 'main', children = '本文へ移動' }: SkipLinkProps) {
  return (
    <a className="lc-skip-link" href={`#${targetId}`}>
      {children}
    </a>
  );
}
