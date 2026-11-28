import { cx } from '../cx';

export interface FriendAvatarProps {
  name: string | null | undefined;
  pictureUrl?: string | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

/** 友だちのアイコン。画像が無ければ名前の頭文字。名前は隣の文字で読むので、画像は飾り（alt=""） */
export function FriendAvatar({ name, pictureUrl, size = 'md', className }: FriendAvatarProps) {
  const cls = cx('lc-crm-avatar', `lc-crm-avatar--${size}`, className);
  if (pictureUrl) return <img className={cls} src={pictureUrl} alt="" loading="lazy" />;
  const initial = (name ?? '').trim().slice(0, 1) || '?';
  return (
    <span className={cx(cls, 'lc-crm-avatar--initial')} aria-hidden="true">
      {initial}
    </span>
  );
}
