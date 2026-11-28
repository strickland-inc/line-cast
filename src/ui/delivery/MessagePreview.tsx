// 保存の形（種別と本文）から、LINE のトーク画面に近い形で1通を描く。
// Flex は box・text・image・button・separator を素直に並べる簡易表示で、LINE の見た目とは細部が違う。
import type { ReactNode } from 'react';
import { ChatBubble } from '../layout';
import { cx } from '../cx';
import { messageTypeLabel, parseImageContent, parseJsonObject } from './messages';

type FlexNode = Record<string, unknown>;

function asNode(value: unknown): FlexNode | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as FlexNode) : null;
}

function FlexElement({ node, depth }: { node: FlexNode; depth: number }): ReactNode {
  if (depth > 12) return null;
  switch (node.type) {
    case 'box': {
      const children = Array.isArray(node.contents) ? node.contents : [];
      return (
        <div className={cx('lc-flex-box', node.layout === 'horizontal' || node.layout === 'baseline' ? 'lc-flex-box--row' : undefined)}>
          {children.map((child, i) => {
            const c = asNode(child);
            return c ? <FlexElement key={i} node={c} depth={depth + 1} /> : null;
          })}
        </div>
      );
    }
    case 'text':
      return (
        <p className={cx('lc-flex-text', node.weight === 'bold' && 'lc-flex-text--bold')}>
          {typeof node.text === 'string' ? node.text : Array.isArray(node.contents) ? node.contents.map((s) => (asNode(s)?.text as string) ?? '').join('') : ''}
        </p>
      );
    case 'image':
      return typeof node.url === 'string' ? <img className="lc-flex-image" src={node.url} alt="" loading="lazy" /> : null;
    case 'button': {
      const action = asNode(node.action);
      const label = typeof action?.label === 'string' ? action.label : 'ボタン';
      return <span className="lc-flex-button">{label}</span>;
    }
    case 'separator':
      return <hr className="lc-flex-separator" />;
    default:
      return null;
  }
}

function FlexBubble({ bubble }: { bubble: FlexNode }) {
  const sections = ['header', 'hero', 'body', 'footer'] as const;
  return (
    <div className="lc-flex-bubble">
      {sections.map((key) => {
        const section = asNode(bubble[key]);
        return section ? (
          <div key={key} className={`lc-flex-bubble__${key}`}>
            <FlexElement node={section} depth={0} />
          </div>
        ) : null;
      })}
    </div>
  );
}

function FlexPreview({ content }: { content: string }) {
  const parsed = parseJsonObject(content);
  if (!parsed) return <p className="lc-message-preview__invalid">JSON として読めないため、プレビューを表示できません。</p>;
  const container = parsed.type === 'flex' ? asNode(parsed.contents) : parsed;
  if (!container) return <p className="lc-message-preview__invalid">Flex の中身がありません。</p>;
  if (container.type === 'carousel') {
    const bubbles = (Array.isArray(container.contents) ? container.contents : []).map(asNode).filter((b): b is FlexNode => b !== null);
    return (
      <div className="lc-flex-carousel" role="group" aria-label={`カルーセル（${bubbles.length}枚）`} tabIndex={0}>
        {bubbles.map((b, i) => (
          <FlexBubble key={i} bubble={b} />
        ))}
      </div>
    );
  }
  if (container.type === 'bubble') return <FlexBubble bubble={container} />;
  return <p className="lc-message-preview__invalid">bubble か carousel ではないため、プレビューを表示できません。</p>;
}

export interface MessagePreviewProps {
  type: string;
  content: string;
  /** 見出し。省くと「プレビュー」 */
  label?: string;
  className?: string;
}

/** 1通のプレビュー。見出しの下に、送信の吹き出しとして描く */
export function MessagePreview({ type, content, label = 'プレビュー', className }: MessagePreviewProps) {
  let body: ReactNode;
  if (!content.trim()) {
    body = <p className="lc-message-preview__invalid">本文がまだありません。</p>;
  } else if (type === 'image') {
    const image = parseImageContent(content);
    body = image.originalContentUrl ? (
      <img className="lc-message-preview__image" src={image.previewImageUrl || image.originalContentUrl} alt="送信する画像" loading="lazy" />
    ) : (
      <p className="lc-message-preview__invalid">画像の URL がありません。</p>
    );
  } else if (type === 'flex' || type === 'carousel') {
    body = <FlexPreview content={content} />;
  } else {
    body = <span className="lc-message-preview__text">{content}</span>;
  }
  return (
    <figure className={cx('lc-message-preview', className)}>
      <figcaption className="lc-message-preview__caption">
        {label}
        <span className="lc-message-preview__type">（{messageTypeLabel(type)}）</span>
      </figcaption>
      <div className="lc-message-preview__screen">
        {type === 'text' ? <ChatBubble direction="out" sender="送信するメッセージ">{body}</ChatBubble> : <div className="lc-message-preview__rich">{body}</div>}
      </div>
    </figure>
  );
}
