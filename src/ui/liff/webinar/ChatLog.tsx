import { useEffect, useRef } from 'react';
import { Button } from '../../index';
import type { ChatItem, CtaCard } from './types';

export interface ChatLogProps {
  items: ChatItem[];
  onOpenCta?: (card: CtaCard) => void;
}

/**
 * コメントの流れ。毎秒増えるので読み上げは切る（aria-live="off"）。
 * 利用者が必要とする CTA の到着は、親が別の live 領域で知らせる
 */
export function ChatLog({ items, onOpenCta }: ChatLogProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollTo?.({ top: ref.current.scrollHeight });
  }, [items]);
  return (
    <div ref={ref} className="lc-wb-chat__list" role="log" aria-live="off" aria-label="コメント一覧" tabIndex={0}>
      <ul className="lc-wb-chat__items">
      {items.map((item) =>
        item.ctaCard ? (
          <li key={item.key} className="lc-wb-card">
            <h3 className="lc-wb-card__title">{item.ctaCard.title}</h3>
            {item.ctaCard.body && <p className="lc-wb-card__body">{item.ctaCard.body}</p>}
            {onOpenCta && (
              <Button fullWidth onClick={() => onOpenCta(item.ctaCard!)}>
                {item.ctaCard.buttonLabel}
              </Button>
            )}
          </li>
        ) : (
          <li key={item.key} className="lc-wb-msg">
            <span className={item.mine ? 'lc-wb-msg__name lc-wb-msg__name--mine' : 'lc-wb-msg__name'}>{item.authorName}</span>
            <span className="lc-wb-msg__body">{item.body}</span>
          </li>
        ),
      )}
      </ul>
    </div>
  );
}
