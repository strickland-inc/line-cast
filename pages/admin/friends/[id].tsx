// /admin/friends/:id（友だちの詳細）。中身は src/ui/crm/FriendDetailPanel。データは [id].server.ts。
import '../../../src/styles/pages/crm.css';
import type { Href } from 'void/routes';
import { LinkButton, PageHeader } from '../../../src/ui';
import { displayNameOf } from '../../../src/ui/crm/format';
import { FriendDetailPanel, type RichMenuState } from '../../../src/ui/crm/FriendDetailPanel';
import type { Props } from './[id].server';

export default function FriendDetailPage({ panel, tags, richMenu }: Props) {
  const name = displayNameOf(panel.friend.displayName);
  const base = `/admin/friends/${encodeURIComponent(panel.friend.id)}`;
  return (
    <div className="lc-stack">
      <PageHeader
        title={`${name}さんの詳細`}
        breadcrumbs={[{ label: '友だちリスト', href: '/admin/friends' as Href }, { label: name }]}
      />
      <FriendDetailPanel
        panel={panel}
        allTags={tags}
        actionPath={base}
        headingLevel={2}
        richMenu={richMenu as unknown as Promise<RichMenuState> | null}
        richMenuHref={`${base}?richMenu=1`}
        profileActions={
          <div>
            <LinkButton href={`/admin/chats?friend=${encodeURIComponent(panel.friend.id)}` as Href} variant="secondary" size="sm">
              個別チャットを開く
            </LinkButton>
          </div>
        }
      />
    </div>
  );
}
