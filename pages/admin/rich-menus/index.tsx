// /admin/rich-menus。LINE 公式アカウントの現状（デフォルト、メニュー数、LINE 上のメニューの表）と、管理画面で作るメニューのカード。
import '../../../src/styles/pages/delivery.css';
import { Link } from '@void/react';
import { useState } from 'react';
import type { Href } from 'void/routes';
import { Button, ConfirmDialog, DataTable, EmptyState, LinkButton, Notification, PageHeader, StatusBadge, type DataTableColumn } from '../../../src/ui';
import { AccountScope, ActionFeedback, useRunAction } from '../../../src/ui/delivery';
import { ApplyDialog } from '../../../src/ui/delivery/rich-menus/ApplyDialog';
import { IMAGE_DIMENSIONS } from '../../../src/ui/delivery/rich-menus/geometry';
import type { Props } from './index.server';

type Group = Props['groups'][number];
type LineMenu = NonNullable<Props['line']>['menus'][number];

const editHref = (id: string) => `/admin/rich-menus/edit?id=${encodeURIComponent(id)}` as Href;
const sizeText = (size: 'large' | 'compact') => `${IMAGE_DIMENSIONS[size].width}×${IMAGE_DIMENSIONS[size].height}`;

export default function RichMenusPage({ viewer, account, accountId, groups, groupsError, line, lineError, tags }: Props) {
  const { pending, error, notice, run, clear, setError } = useRunAction();
  const [applying, setApplying] = useState<Group | null>(null);
  const [deleting, setDeleting] = useState<Group | null>(null);
  const [importing, setImporting] = useState<LineMenu | null>(null);
  const [removing, setRemoving] = useState<LineMenu | null>(null);

  const requestDelete = (g: Group) => {
    if (g.status === 'published') {
      setError(`「${g.name}」は LINE に登録済みのため削除できません。編集画面の「LINE から取り下げ」を押してから削除してください。`);
      return;
    }
    setDeleting(g);
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    const target = deleting;
    const res = await run('delete', '/admin/rich-menus?delete', { data: { groupId: target.id }, success: `「${target.name}」を削除しました。` });
    if (res) setDeleting(null);
  };

  const confirmImport = async () => {
    if (!importing) return;
    const target = importing;
    const res = await run('import', '/admin/rich-menus?importExternal', { data: { richMenuId: target.richMenuId }, success: `「${target.name}」を管理画面に取り込みました。` });
    if (res) setImporting(null);
  };

  const confirmRemove = async () => {
    if (!removing) return;
    const target = removing;
    const res = await run('remove', '/admin/rich-menus?deleteExternal', { data: { richMenuId: target.richMenuId }, success: `「${target.name}」を LINE から削除しました。` });
    if (res) setRemoving(null);
  };

  const columns: DataTableColumn<LineMenu>[] = [
    { key: 'image', header: '画像', cell: (m) => <img className="lc-rm-thumb" src={m.imageUrl} alt={`メニュー「${m.name}」の画像`} loading="lazy" /> },
    {
      key: 'name',
      header: '名前',
      rowHeader: true,
      cell: (m) => (
        <span className="lc-stack lc-stack--sm">
          {m.isCurrentDefault && <StatusBadge tone="success">DEFAULT</StatusBadge>}
          <span>{m.name}</span>
        </span>
      ),
    },
    { key: 'chatBarText', header: 'トーク表示の文言' },
    { key: 'richMenuId', header: 'メニュー ID', cell: (m) => <code className="lc-rm-id">{m.richMenuId}</code> },
    { key: 'size', header: 'サイズ', cell: (m) => `${m.size.width}×${m.size.height}` },
    { key: 'areasCount', header: '領域数', align: 'end', cell: (m) => `${m.areasCount} 個` },
    {
      key: 'managed',
      header: '管理状態',
      cell: (m) =>
        m.adminInfo ? (
          <span>
            <Link href={editHref(m.adminInfo.groupId)}>{m.adminInfo.groupName}</Link>（{m.adminInfo.pageName}）
          </span>
        ) : (
          <StatusBadge tone="warning">管理画面外</StatusBadge>
        ),
    },
    {
      key: 'operations',
      header: '操作',
      cell: (m) =>
        m.adminManaged ? null : (
          <span className="lc-delivery-actions">
            <Button size="sm" variant="secondary" onClick={() => setImporting(m)} aria-label={`「${m.name}」を管理画面に取り込む`}>取り込む</Button>
            <Button size="sm" variant="tertiary" icon="trash" onClick={() => setRemoving(m)} aria-label={`「${m.name}」を LINE から削除`}>LINE から削除</Button>
          </span>
        ),
    },
  ];

  const newButton = (
    <LinkButton href={'/admin/rich-menus/new' as Href} icon="plus" variant="primary">新規作成</LinkButton>
  );

  return (
    <div className="lc-stack">
      <PageHeader
        title="リッチメニュー"
        description="トーク画面の下に出るメニューを作り、LINE に登録して友だちに表示します。"
        meta={<AccountScope account={account} />}
        actions={accountId ? newButton : undefined}
      />

      <ActionFeedback error={applying ? null : error} notice={notice} onDismiss={clear} />

      {!viewer.canManage && accountId && (
        <Notification type="info" title="閲覧のみの操作があります" announce="none">
          <p>メニューを友だちに表示する操作は、オーナーか管理者だけができます。</p>
        </Notification>
      )}

      {!accountId ? (
        <EmptyState title="アカウントを選択してください" description="サイドバーで LINE アカウントを選ぶと、そのアカウントのリッチメニューが表示されます。" />
      ) : (
        <>
          {groupsError && (
            <Notification type="error" title="リッチメニューを読み込めませんでした">
              <p>{groupsError}</p>
            </Notification>
          )}
          {lineError && (
            <Notification type="warning" title="LINE 公式アカウントの状態取得に失敗しました">
              <p>{lineError}</p>
            </Notification>
          )}

          <section className="lc-stack" aria-labelledby="rm-line-title">
            <h2 id="rm-line-title" className="lc-rm-section-title">LINE 公式アカウントの現状</h2>
            {line ? (
              <>
                <dl className="lc-delivery-meta">
                  <dt>全員のデフォルト</dt>
                  <dd>
                    {line.defaultMenu ? (
                      <>
                        {line.defaultMenu.name ?? '名前を取得できないメニュー'}
                        {line.defaultMenu.groupId ? (
                          <>（管理画面：<Link href={editHref(line.defaultMenu.groupId)}>{line.defaultMenu.groupName}</Link>）</>
                        ) : (
                          <>（管理画面外で設定）</>
                        )}
                        <br />
                        <code className="lc-rm-id">{line.defaultMenu.richMenuId}</code>
                      </>
                    ) : (
                      '設定なし'
                    )}
                  </dd>
                  <dt>LINE 上のメニュー</dt>
                  <dd>
                    {line.menus.length} 個（うち管理画面外 {line.externalCount} 個）
                  </dd>
                </dl>
                <DataTable
                  caption="LINE 上のリッチメニュー"
                  columns={columns}
                  rows={line.menus}
                  rowKey={(m) => m.richMenuId}
                  empty="LINE 上にリッチメニューがありません。"
                />
              </>
            ) : (
              !lineError && <p>LINE の状態を読み込めていません。</p>
            )}
          </section>

          <section className="lc-stack" aria-labelledby="rm-groups-title">
            <h2 id="rm-groups-title" className="lc-rm-section-title">管理画面で作成と編集をするメニュー</h2>
            {groups.length === 0 && !groupsError ? (
              <EmptyState title="まだリッチメニューが作成されていません" description="新規作成から、テンプレートを選んで始められます。" action={newButton} />
            ) : (
              <ul className="lc-rm-grid" role="list" aria-label="管理画面のリッチメニュー">
                {groups.map((g) => (
                  <li key={g.id} className="lc-rm-card">
                    <article className="lc-stack lc-stack--sm" aria-labelledby={`rm-${g.id}`}>
                      <div className="lc-rm-card__thumb">
                        {g.thumbnailUrl ? <img src={g.thumbnailUrl} alt={`メニュー「${g.name}」のサムネイル`} loading="lazy" /> : <span>画像なし</span>}
                      </div>
                      <h3 className="lc-rm-card__title" id={`rm-${g.id}`}>
                        <Link href={editHref(g.id)}>{g.name}</Link>
                      </h3>
                      <p className="lc-cluster lc-cluster--sm">
                        <StatusBadge tone={g.status === 'published' ? 'success' : 'neutral'}>{g.status === 'published' ? 'LINE 登録済み' : '下書き'}</StatusBadge>
                        {g.isDefaultForAll && <StatusBadge tone="info" icon="check">全員のデフォルト</StatusBadge>}
                      </p>
                      <dl className="lc-delivery-meta">
                        <dt>トーク表示</dt>
                        <dd>{g.chatBarText}</dd>
                        <dt>サイズ</dt>
                        <dd>{sizeText(g.size)}</dd>
                        <dt>初期表示</dt>
                        <dd>{g.selected ? '開く' : '閉じる'}</dd>
                      </dl>
                      <div className="lc-delivery-actions">
                        <LinkButton href={editHref(g.id)} size="sm" variant="secondary" icon="edit" aria-label={`「${g.name}」を編集`}>編集</LinkButton>
                        {viewer.canManage && g.status === 'published' && (
                          <Button size="sm" variant="primary" onClick={() => { clear(); setApplying(g); }} aria-label={`「${g.name}」を友だちに表示`}>友だちに表示</Button>
                        )}
                        <Button size="sm" variant="tertiary" icon="trash" onClick={() => requestDelete(g)} aria-label={`「${g.name}」を削除`}>削除</Button>
                      </div>
                    </article>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {viewer.canManage && (
        <ApplyDialog open={applying !== null} onClose={() => setApplying(null)} group={applying} tags={tags} run={run} pending={pending === 'apply'} error={applying ? error : null} />
      )}

      <ConfirmDialog open={deleting !== null} title="リッチメニューを削除しますか" confirmLabel="削除する" danger pending={pending === 'delete'} onCancel={() => setDeleting(null)} onConfirm={confirmDelete}>
        <p>下書きの「{deleting?.name}」を削除します。この操作は取り消せません。</p>
      </ConfirmDialog>

      <ConfirmDialog open={importing !== null} title="管理画面に取り込みますか" confirmLabel="取り込む" pending={pending === 'import'} onCancel={() => setImporting(null)} onConfirm={confirmImport}>
        <p>LINE 上のメニュー「{importing?.name}」を、管理画面で編集できるメニュー（1 ページ）として取り込みます。LINE 上のメニューはそのまま残ります。</p>
      </ConfirmDialog>

      <ConfirmDialog open={removing !== null} title="LINE からメニューを削除しますか" confirmLabel="LINE から削除する" danger pending={pending === 'remove'} onCancel={() => setRemoving(null)} onConfirm={confirmRemove}>
        <p>管理画面の外で作られたメニュー「{removing?.name}」を、LINE 公式アカウントから削除します。この操作は取り消せません。</p>
      </ConfirmDialog>
    </div>
  );
}

