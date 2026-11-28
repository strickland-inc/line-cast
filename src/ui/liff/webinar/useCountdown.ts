import { useEffect, useRef, useState } from 'react';
import { countdownText } from './helpers';

/** 開始までの表示。0 になったら onZero（画面を読み直す）を 1 回呼ぶ。nextSessionAt が null なら何もしない */
export function useCountdown(nextSessionAt: number | null, onZero: () => void): string {
  const [text, setText] = useState(() => countdownText(nextSessionAt, Date.now()));
  const zero = useRef(onZero);
  zero.current = onZero;
  useEffect(() => {
    if (nextSessionAt === null) return;
    const tick = () => {
      if (nextSessionAt - Math.floor(Date.now() / 1000) <= 0) {
        clearInterval(timer);
        zero.current();
        return;
      }
      setText(countdownText(nextSessionAt, Date.now()));
    };
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [nextSessionAt]);
  return text;
}
