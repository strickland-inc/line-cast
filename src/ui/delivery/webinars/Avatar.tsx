export function Avatar({ name, pictureUrl }: { name: string; pictureUrl: string | null }) {
  if (pictureUrl) return <img className="lc-wb-avatar" src={pictureUrl} alt="" loading="lazy" />;
  return (
    <span className="lc-wb-avatar lc-wb-avatar--initial" aria-hidden="true">
      {name.trim().slice(0, 1) || '?'}
    </span>
  );
}
