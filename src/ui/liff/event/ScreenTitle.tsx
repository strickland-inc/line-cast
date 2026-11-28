// 画面の h1。画面を切り替えたあと、読み上げとキーボードの位置が新しい画面の先頭に来るようにフォーカスを受ける
import { useEffect, useRef, type ReactNode } from 'react';

export function ScreenTitle({ children, focus, className }: { children: ReactNode; focus?: boolean; className?: string }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focus) ref.current?.focus({ preventScroll: false });
  }, [focus]);
  return (
    <h1 ref={ref} tabIndex={-1} className={className}>
      {children}
    </h1>
  );
}
