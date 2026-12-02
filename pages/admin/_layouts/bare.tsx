import '../../../src/styles/tokens.css';
import '../../../src/styles/base.css';
import '../../../src/styles/components.css';
import type { ReactNode } from 'react';

export default function BareLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
