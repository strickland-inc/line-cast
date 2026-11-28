// 1件のメッセージの中身。text は改行を保って出し、画像・スタンプ・Flex などは種別が分かる形にする。
import { messagePreview } from './format';

function parse(content: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(content);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const SAFE_URL = /^https?:\/\//;

export function MessageContent({ type, content }: { type: string; content: string }) {
  if (type === 'text') return <p className="lc-crm-message__text">{content}</p>;
  const data = parse(content);
  if (type === 'image') {
    const src = [data?.previewImageUrl, data?.originalContentUrl].find((u): u is string => typeof u === 'string' && SAFE_URL.test(u));
    if (src) {
      return (
        <a href={String(data?.originalContentUrl ?? src)} target="_blank" rel="noreferrer noopener" className="lc-crm-message__image-link">
          <img src={src} alt="送られた画像" className="lc-crm-message__image" loading="lazy" />
          <span className="lc-visually-hidden">（新しいタブで開く）</span>
        </a>
      );
    }
    return <p className="lc-crm-message__text">[画像]</p>;
  }
  if (type === 'flex') {
    const alt = typeof data?.altText === 'string' ? data.altText : null;
    return (
      <p className="lc-crm-message__text">
        <span className="lc-crm-message__kind">Flex メッセージ</span>
        {alt ? `：${alt}` : ''}
      </p>
    );
  }
  if (type === 'sticker') {
    return <p className="lc-crm-message__text">[スタンプ]</p>;
  }
  return <p className="lc-crm-message__text">{messagePreview(type, content)}</p>;
}
