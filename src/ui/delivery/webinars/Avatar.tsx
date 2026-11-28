// 参加者のアイコン。画像が無ければ名前の頭文字。名前は隣の文字で読むので、画像は飾り（alt=""）
export function Avatar({ name, pictureUrl }: { name: string; pictureUrl: string | null }) {
  if (pictureUrl) return <img className="lc-wb-avatar" src={pictureUrl} alt="" loading="lazy" />;
  return (
    <span className="lc-wb-avatar lc-wb-avatar--initial" aria-hidden="true">
      {name.trim().slice(0, 1) || '?'}
    </span>
  );
}
