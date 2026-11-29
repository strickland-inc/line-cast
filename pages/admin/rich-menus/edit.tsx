// /admin/rich-menus/edit?id=。ページ（タブ）ごとに画像と領域を編集し、下書き保存、LINE への登録と取り下げ、削除をする。
import '../../../src/styles/pages/delivery.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Href } from 'void/routes';
import { Button, Card, Checkbox, ConfirmDialog, Dialog, EmptyState, LinkButton, Notification, PageHeader, StatusBadge, Tabs, TextField } from '../../../src/ui';
import { AccountScope, ActionFeedback, useRunAction } from '../../../src/ui/delivery';
import { AreaEditor } from '../../../src/ui/delivery/rich-menus/AreaEditor';
import { AreaProperties } from '../../../src/ui/delivery/rich-menus/AreaProperties';
import { IMAGE_DIMENSIONS } from '../../../src/ui/delivery/rich-menus/geometry';
import {
  CHAT_BAR_MAX,
  NAME_MAX,
  describeAction,
  draftFromGroup,
  draftSignature,
  draftToPayload,
  nextTempPageId,
  pagesReferencing,
  validateForPublish,
  validatePayload,
  type Draft,
  type EditorArea,
  type EditorPage,
  type GroupDetail,
} from '../../../src/ui/delivery/rich-menus/model';
import type { Props } from './edit.server';

const LIST_HREF = '/admin/rich-menus' as Href;
const imageUrl = (key: string) => `/api/rich-menu-images/${key.split('/').map(encodeURIComponent).join('/')}`;

interface GroupResult {
  kind?: string;
  group?: GroupDetail;
  warnings?: string[];
  pageId?: string;
  imageR2Key?: string;
}

export default function EditRichMenuPage(props: Props) {
  const { state, group, account } = props;
  if (state === 'ok' && group) return <Editor key={group.id} group={group} account={account} />;
  const messages = {
    'missing-id': ['id クエリパラメータが必要です', '一覧から編集するメニューを選んでください。'],
    'not-found': ['リッチメニューが見つかりません', '削除されたか、ID が違う可能性があります。'],
    'other-account': ['別の LINE アカウントのメニューです', 'サイドバーでアカウントを切り替えるか、一覧から開き直してください。'],
    ok: ['読み込めませんでした', 'もう一度開き直してください。'],
  } as const;
  const [title, text] = messages[state];
  return (
    <div className="lc-stack">
      <PageHeader title="リッチメニューの編集" meta={account ? undefined : <AccountScope account={null} />} />
      <EmptyState title={title} description={text} icon="warning" action={<LinkButton href={LIST_HREF} variant="secondary">一覧へ戻る</LinkButton>} />
    </div>
  );
}

function Editor({ group, account }: { group: GroupDetail; account: Props['account'] }) {
  const { pending, error, notice, run, clear, setError } = useRunAction();
  const initial = useMemo(() => draftFromGroup(group), [group.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft] = useState<Draft>(initial);
  const [baseline, setBaseline] = useState(() => draftSignature(initial));
  const [server, setServer] = useState(group);
  const [pageId, setPageId] = useState(initial.pages[0]!.id);
  const [areaId, setAreaId] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const [previewMessage, setPreviewMessage] = useState('');
  const [problems, setProblems] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<string[] | null>(null);
  const [published, setPublished] = useState(false);
  const [confirm, setConfirm] = useState<null | 'publish' | 'unpublish' | 'page'>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirmName, setConfirmName] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => setServer(group), [group]);

  const isPublished = server.status === 'published';
  const dirty = draftSignature(draft) !== baseline;
  const busy = pending !== null;
  const dims = IMAGE_DIMENSIONS[server.size];
  const page = draft.pages.find((p) => p.id === pageId) ?? draft.pages[0]!;
  const pageIndex = draft.pages.indexOf(page);
  const area = page.areas.find((a) => a.id === areaId) ?? null;
  const areaIndex = area ? page.areas.indexOf(area) : -1;
  const savedPages = draft.pages.filter((p) => p.saved).map((p) => ({ id: p.id, name: p.name }));

  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const patchDraft = (fn: (d: Draft) => Draft) => setDraft(fn);
  const patchPage = (id: string, fn: (p: EditorPage) => EditorPage) => patchDraft((d) => ({ ...d, pages: d.pages.map((p) => (p.id === id ? fn(p) : p)) }));

  const adopt = (next: GroupDetail) => {
    const fresh = draftFromGroup(next);
    setDraft(fresh);
    setBaseline(draftSignature(fresh));
    setServer(next);
    setPageId(fresh.pages[Math.min(pageIndex, fresh.pages.length - 1)]!.id);
    setAreaId(null);
  };

  const save = async (success?: string): Promise<boolean> => {
    const payload = draftToPayload(draft);
    const errors = validatePayload(payload, server.size, new Set(savedPages.map((p) => p.id)));
    setProblems(errors);
    if (errors.length > 0) return false;
    const res = await run('save', '/admin/rich-menus/edit?save', { data: { groupId: group.id, ...payload }, success });
    const result = res?.result as GroupResult | undefined;
    if (!result?.group) return false;
    adopt(result.group);
    return true;
  };

  const requestPublish = () => {
    const errors = validateForPublish(draft);
    setProblems(errors);
    if (errors.length === 0) setConfirm('publish');
  };

  const publish = async () => {
    setConfirm(null);
    setPublished(false);
    if (!(await save())) return;
    const res = await run('publish', '/admin/rich-menus/edit?publish');
    const result = res?.result as GroupResult | undefined;
    if (result?.group) {
      setServer(result.group);
      setPublished(true);
      setWarnings(null);
    }
  };

  const unpublish = async () => {
    setConfirm(null);
    setPublished(false);
    const res = await run('unpublish', '/admin/rich-menus/edit?unpublish', { success: 'LINE から取り下げました。下書きに戻っています。' });
    const result = res?.result as GroupResult | undefined;
    if (result?.group) {
      setServer(result.group);
      setWarnings(result.warnings ?? []);
    }
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (file.type !== 'image/png' && file.type !== 'image/jpeg') {
      setError('画像は PNG か JPEG にしてください。');
      return;
    }
    if (file.size > 1024 * 1024) {
      setError('画像が 1MB を超えています。1MB 以下にしてください。');
      return;
    }
    const res = await run('upload', '/admin/rich-menus/edit?uploadImage', { data: { groupId: group.id, pageId: page.id, file }, success: '画像を保存しました。' });
    const result = res?.result as GroupResult | undefined;
    if (result?.kind === 'richMenuImage' && result.pageId && result.imageR2Key) {
      patchPage(result.pageId, (p) => ({ ...p, imageKey: result.imageR2Key! }));
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  const addPage = () => {
    const id = nextTempPageId(draft.pages);
    patchDraft((d) => ({ ...d, pages: [...d.pages, { id, saved: false, name: `ページ ${d.pages.length + 1}`, imageKey: null, areas: [] }] }));
    setPageId(id);
    setAreaId(null);
  };

  const requestDeletePage = () => {
    if (draft.pages.length <= 1) {
      setError('ページは 1 つ以上必要なため、削除できません。');
      return;
    }
    const refs = pagesReferencing(draft, page.id);
    if (refs.length > 0) {
      setError(`「${page.name}」は ${refs.map((n) => `「${n}」`).join('、')} のタブ切替の行き先になっているため削除できません。先に切り替え先を変えてください。`);
      return;
    }
    clear();
    setConfirm('page');
  };

  const deletePage = () => {
    setConfirm(null);
    const rest = draft.pages.filter((p) => p.id !== page.id);
    patchDraft((d) => ({ ...d, pages: rest }));
    setPageId(rest[Math.max(0, pageIndex - 1)]!.id);
    setAreaId(null);
  };

  const requestDeleteGroup = () => {
    if (isPublished) {
      setError('LINE に登録済みのメニューは削除できません。先に「LINE から取り下げ」を押してください。');
      return;
    }
    clear();
    setConfirmName('');
    setDeleteOpen(true);
  };

  const deleteGroup = async () => {
    await run('delete', '/admin/rich-menus/edit?delete', { data: { groupId: group.id, confirmName } });
  };

  const onPreviewAction = (a: EditorArea) => {
    setPreviewMessage(describeAction(a, draft.pages));
    if (a.actionType === 'uri' && typeof a.actionData.uri === 'string' && /^https?:\/\//i.test(a.actionData.uri)) {
      window.open(a.actionData.uri, '_blank', 'noopener,noreferrer');
    } else if (a.actionType === 'richmenuswitch') {
      const target = draft.pages.find((p) => p.id === a.actionData.targetPageId);
      if (target) {
        setPageId(target.id);
        setAreaId(null);
      }
    }
  };

  const tabs = draft.pages.map((p) => ({
    id: p.id,
    label: p.name || 'ページ',
    badge: p.saved ? undefined : '未保存',
    panel:
      p.id === page.id ? (
        <div className="lc-rm-layout">
          <div className="lc-stack">
            <AreaEditor
              size={server.size}
              imageUrl={p.imageKey ? imageUrl(p.imageKey) : null}
              imageAlt={`ページ「${p.name}」のメニュー画像`}
              areas={p.areas}
              selectedId={areaId}
              onSelect={setAreaId}
              onAreasChange={(areas) => patchPage(p.id, (x) => ({ ...x, areas }))}
              preview={preview}
              onPreviewAction={onPreviewAction}
              disabled={busy}
            />
            <Checkbox label="プレビュー（領域を押すと動作を確かめられます）" checked={preview} onChange={(e) => { setPreview(e.target.checked); setPreviewMessage(''); }} />
            <p className="lc-rm-preview-status" role="status">{preview ? previewMessage : ''}</p>
          </div>
          <div className="lc-stack">
            <Card title="ページの設定" headingLevel={3}>
              <div className="lc-stack lc-stack--sm">
                <TextField label="ページ名" required maxLength={NAME_MAX} value={p.name} onChange={(e) => patchPage(p.id, (x) => ({ ...x, name: e.target.value }))} />
                <p>画像：{p.imageKey ? '設定済み' : 'まだありません'}（{dims.width}×{dims.height}、PNG か JPEG、1MB まで）</p>
                <div>
                  <label className="lc-rm-file">
                    <span className="lc-upload__label">画像を選ぶ</span>
                    <input ref={fileRef} className="lc-upload__input" type="file" accept="image/png,image/jpeg" disabled={!p.saved || busy} onChange={(e) => void upload(e.target.files?.[0])} />
                  </label>
                  {!p.saved && <p className="lc-upload__status">このページはまだ保存されていません。「下書き保存」を押すと画像を選べます。</p>}
                  {pending === 'upload' && <p className="lc-upload__status" role="status">画像を送っています。</p>}
                </div>
              </div>
            </Card>
            <Card title="選んだ領域" headingLevel={3}>
              {area ? (
                <AreaProperties
                  key={area.id}
                  area={area}
                  index={areaIndex}
                  size={server.size}
                  targets={savedPages}
                  disabled={busy}
                  onChange={(next) => patchPage(p.id, (x) => ({ ...x, areas: x.areas.map((a) => (a.id === next.id ? next : a)) }))}
                />
              ) : (
                <p>領域を選ぶと、位置と大きさ、タップしたときの動作を設定できます。</p>
              )}
            </Card>
          </div>
        </div>
      ) : null,
  }));

  return (
    <div className="lc-stack">
      <PageHeader
        title="リッチメニューの編集"
        breadcrumbs={[{ label: 'リッチメニュー', href: LIST_HREF }, { label: server.name }]}
        description={
          <span className="lc-cluster lc-cluster--sm">
            <strong>{server.name}</strong>
            <span>{dims.width}×{dims.height}</span>
            <StatusBadge tone={isPublished ? 'success' : 'neutral'}>{isPublished ? 'LINE 登録済み' : '下書き'}</StatusBadge>
            {dirty && <StatusBadge tone="warning">未保存の変更あり</StatusBadge>}
          </span>
        }
        meta={account ? undefined : <AccountScope account={null} />}
      />

      <ActionFeedback error={confirm || deleteOpen ? null : error} notice={notice} onDismiss={clear} />
      {problems.length > 0 && (
        <Notification type="error" title="内容を直してください" onDismiss={() => setProblems([])}>
          <ul>{problems.map((m) => <li key={m}>{m}</li>)}</ul>
        </Notification>
      )}
      {published && (
        <Notification type="success" title="LINE に登録しました" onDismiss={() => setPublished(false)}>
          <p>友だちにメニューを見せるには、一覧の「友だちに表示」で対象を選んでください。</p>
          <p><LinkButton href={LIST_HREF} size="sm" variant="secondary">一覧で友だちに表示する</LinkButton></p>
        </Notification>
      )}
      {warnings && warnings.length > 0 && (
        <Notification type="warning" title="取り下げで警告がありました" onDismiss={() => setWarnings(null)}>
          <p>下書きには戻りましたが、LINE 側の削除で次の警告が出ています（LINE からの原文）。</p>
          <ul>{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        </Notification>
      )}

      <Card title="メニューの設定">
        <div className="lc-rm-fields">
          <TextField label="メニュー名" required maxLength={NAME_MAX} value={draft.name} onChange={(e) => patchDraft((d) => ({ ...d, name: e.target.value }))} />
          <TextField label="トーク画面下の文言" required maxLength={CHAT_BAR_MAX} hint={`${CHAT_BAR_MAX} 字まで`} value={draft.chatBarText} onChange={(e) => patchDraft((d) => ({ ...d, chatBarText: e.target.value }))} />
        </div>
        <Checkbox label="トークを開いたときにメニューを表示する" checked={draft.selected} onChange={(e) => patchDraft((d) => ({ ...d, selected: e.target.checked }))} />
      </Card>

      <div className="lc-stack lc-stack--sm">
        <div className="lc-delivery-actions">
          <Button icon="plus" variant="secondary" size="sm" onClick={addPage} disabled={busy}>ページを追加</Button>
        </div>
        <Tabs
          label="ページ"
          tabs={tabs}
          selectedId={page.id}
          onSelect={(id) => { setPageId(id); setAreaId(null); }}
        />
      </div>

      <div className="lc-delivery-actions">
        <Button variant="secondary" onClick={() => void save('下書きを保存しました。')} loading={pending === 'save'} disabled={busy && pending !== 'save'}>下書き保存</Button>
        <Button onClick={requestPublish} loading={pending === 'publish'} disabled={busy && pending !== 'publish'}>{isPublished ? 'LINE に再登録' : 'LINE に登録'}</Button>
      </div>

      <Card title="危険な操作">
        <div className="lc-delivery-actions">
          {isPublished && <Button variant="secondary" onClick={() => setConfirm('unpublish')} disabled={busy}>LINE から取り下げ</Button>}
          <Button variant="secondary" icon="trash" onClick={requestDeletePage} disabled={busy}>このページを削除</Button>
          <Button variant="danger" icon="trash" onClick={requestDeleteGroup} disabled={busy}>メニュー全体を削除</Button>
        </div>
      </Card>

      <ConfirmDialog open={confirm === 'publish'} title={isPublished ? 'LINE に再登録しますか' : 'LINE に登録しますか'} confirmLabel={isPublished ? '再登録する' : '登録する'} onCancel={() => setConfirm(null)} onConfirm={publish}>
        <p>変更を下書き保存してから、LINE にメニューを登録します。登録しただけでは友だちには表示されません。</p>
      </ConfirmDialog>
      <ConfirmDialog open={confirm === 'unpublish'} title="LINE から取り下げますか" confirmLabel="取り下げる" danger pending={pending === 'unpublish'} onCancel={() => setConfirm(null)} onConfirm={unpublish}>
        <p>LINE からこのメニューを消し、下書きに戻します。友だちのトーク画面からメニューが消えます。</p>
        {dirty && <p>未保存の変更は取り下げでは保存されません。</p>}
      </ConfirmDialog>
      <ConfirmDialog open={confirm === 'page'} title="ページを削除しますか" confirmLabel="削除する" danger onCancel={() => setConfirm(null)} onConfirm={deletePage}>
        <p>「{page.name}」と、その領域をこの画面から削除します。「下書き保存」を押すまでは保存されません。</p>
      </ConfirmDialog>

      <Dialog
        open={deleteOpen}
        onClose={() => !busy && setDeleteOpen(false)}
        title="メニュー全体を削除"
        actions={
          <>
            <Button variant="secondary" onClick={() => setDeleteOpen(false)} disabled={busy}>キャンセル</Button>
            <Button variant="danger" onClick={deleteGroup} loading={pending === 'delete'} disabled={confirmName !== server.name}>削除する</Button>
          </>
        }
      >
        {error && <Notification type="error" title="削除できませんでした" headingLevel={3}><p>{error}</p></Notification>}
        <p>「{server.name}」とすべてのページを削除します。この操作は取り消せません。</p>
        <TextField label="確認のため、メニュー名を入力してください" value={confirmName} onChange={(e) => setConfirmName(e.target.value)} hint={server.name} />
      </Dialog>
    </div>
  );
}
