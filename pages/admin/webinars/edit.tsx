// /admin/webinars/edit。ウェビナー1件の分析と設定。タブは URL の ?tab= に残す。
import '../../../src/styles/pages/delivery.css';
import { useRouter } from '@void/react';
import { useState } from 'react';
import type { Href } from 'void/routes';
import { Button, ConfirmDialog, ErrorState, LinkButton, Notification, PageHeader, StatusBadge, Tabs } from '../../../src/ui';
import { ActionFeedback, useRunAction } from '../../../src/ui/delivery';
import {
  AnalyticsPanel,
  CommentsPanel,
  CtasPanel,
  STATUS_LABEL,
  STATUS_TONE,
  VideoUpload,
  WebinarForm,
  formatClock,
  type AnalyticsData,
} from '../../../src/ui/delivery/webinars';
import type { Props } from './edit.server';

export default function EditWebinarPage(props: Props) {
  const { viewer, webinar } = props;
  const router = useRouter();
  const { pending, error, notice, run, clear } = useRunAction();
  const [tab, setTab] = useState<string>(props.tab);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (!webinar) {
    return (
      <div className="lc-stack">
        <PageHeader title="ウェビナーの分析と設定" />
        <ErrorState
          title={props.problem === 'missing-id' ? 'ウェビナーが指定されていません' : 'ウェビナーが見つかりませんでした'}
          description={props.problem === 'missing-id' ? 'URL に id が必要です。一覧から開いてください。' : '削除されたか、URL が違います。一覧から開き直してください。'}
          action={
            <LinkButton href={'/admin/webinars' as Href} variant="secondary">
              一覧へ戻る
            </LinkButton>
          }
        />
      </div>
    );
  }

  const selectTab = (id: string) => {
    setTab(id);
    void router.visit(`/admin/webinars/edit?id=${encodeURIComponent(webinar.id)}&tab=${id}` as Href, { replace: true, preserveState: true, preserveScroll: true });
  };

  const remove = async () => {
    await run('delete', '/admin/webinars/edit?delete', { data: { id: webinar.id } });
    setConfirmDelete(false);
  };

  const cta = props.ctaSetting;
  return (
    <div className="lc-stack">
      <PageHeader
        title={webinar.title}
        breadcrumbs={[{ label: 'オートウェビナー', href: '/admin/webinars' as Href }, { label: webinar.title }]}
        meta={
          <dl className="lc-delivery-meta">
            <dt>状態</dt>
            <dd>
              <StatusBadge tone={STATUS_TONE[webinar.status]}>{webinar.status === 'active' ? '24時間 配信中' : STATUS_LABEL[webinar.status]}</StatusBadge>
            </dd>
            <dt>参加画面</dt>
            <dd>
              <code>/webinar/{webinar.slug}</code>
            </dd>
            <dt>動画の長さ</dt>
            <dd>{formatClock(webinar.durationSeconds)}（分:秒）</dd>
            <dt>開催ルール</dt>
            <dd>{webinar.schedule.length} 件</dd>
          </dl>
        }
        actions={
          viewer.canManage ? (
            <Button variant="secondary" icon="trash" onClick={() => setConfirmDelete(true)}>
              このウェビナーを削除
            </Button>
          ) : undefined
        }
      />
      <ActionFeedback error={error} notice={notice} onDismiss={clear} />
      {!viewer.canManage && (
        <Notification type="info" title="閲覧のみ" announce="none">
          <p>設定の変更、削除、動画のアップロード、CTA とコメントの保存はオーナーと管理者だけができます。</p>
        </Notification>
      )}
      <Tabs
        label="ウェビナーの項目"
        selectedId={tab}
        onSelect={selectTab}
        tabs={[
          {
            id: 'analytics',
            label: '概要・分析',
            panel: <AnalyticsPanel analytics={props.analytics as AnalyticsData | null} userComments={props.userComments} />,
          },
          {
            id: 'settings',
            label: '配信設定',
            panel: (
              <div className="lc-stack lc-stack--lg">
                <WebinarForm
                  initial={{ ...webinar, cta }}
                  readOnly={!viewer.canManage}
                  submitLabel="変更を保存"
                  pending={pending === 'save'}
                  error={tab === 'settings' ? error : null}
                  onSubmit={(value) => void run('save', '/admin/webinars/edit?save', { data: { id: webinar.id, ...value } })}
                />
                {viewer.canManage && (
                  <VideoUpload webinarId={webinar.id} videoPrefix={webinar.videoPrefix} durationMinutes={Math.max(1, Math.round(webinar.durationSeconds / 60))} run={run} />
                )}
              </div>
            ),
          },
          {
            id: 'ctas',
            label: 'CTA・フォーム',
            panel: <CtasPanel webinarId={webinar.id} ctas={props.ctas} forms={props.forms} pending={pending === 'save-ctas'} run={run} readOnly={!viewer.canManage} />,
          },
          {
            id: 'comments',
            label: 'コメント演出',
            panel: <CommentsPanel webinarId={webinar.id} comments={props.comments} pending={pending === 'save-comments'} run={run} readOnly={!viewer.canManage} />,
          },
        ]}
      />
      <ConfirmDialog
        open={confirmDelete}
        title="ウェビナーを削除しますか？"
        confirmLabel="削除する"
        danger
        pending={pending === 'delete'}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={remove}
      >
        <p>「{webinar.title}」と、その視聴の記録、コメント、CTA を削除します。予約も消えます。アップロード済みの動画ファイルは消えません。この操作は取り消せません。</p>
      </ConfirmDialog>
    </div>
  );
}
