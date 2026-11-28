// /admin/webinars。オートウェビナーの一覧。カードにタイトル、状態、開催スケジュールの要約、/slug を出す。
import '../../../src/styles/pages/delivery.css';
import { Link } from '@void/react';
import { useState } from 'react';
import type { Href } from 'void/routes';
import { Button, ConfirmDialog, EmptyState, LinkButton, Notification, PageHeader, StatusBadge } from '../../../src/ui';
import { AccountScope, ActionFeedback, useRunAction } from '../../../src/ui/delivery';
import { STATUS_LABEL, STATUS_TONE, describeSchedule } from '../../../src/ui/delivery/webinars';
import type { Props } from './index.server';

type Webinar = Props['webinars'][number];

export default function WebinarsPage({ viewer, webinars }: Props) {
  const { pending, error, notice, run, clear } = useRunAction();
  const [deleting, setDeleting] = useState<Webinar | null>(null);

  const remove = async () => {
    if (!deleting) return;
    const target = deleting;
    const res = await run('delete', '/admin/webinars?delete', { data: { id: target.id }, success: `「${target.title}」を削除しました。` });
    if (res) setDeleting(null);
  };

  const create = viewer.canManage ? (
    <LinkButton href={'/admin/webinars/new' as Href} icon="plus">
      新しいウェビナー
    </LinkButton>
  ) : undefined;

  return (
    <div className="lc-stack">
      <PageHeader
        title="オートウェビナー"
        description="録画した動画を、決めた日時に生配信のように流します。"
        meta={<AccountScope account={null} allAccounts note="ウェビナーはアカウントで分けず、すべて共通です。" />}
        actions={create}
      />
      <ActionFeedback error={error} notice={notice} onDismiss={clear} />
      {!viewer.canManage && (
        <Notification type="info" title="閲覧のみ" announce="none">
          <p>ウェビナーの作成、設定の変更、削除、動画のアップロードはオーナーと管理者だけができます。</p>
        </Notification>
      )}
      {webinars.length === 0 ? (
        <EmptyState
          title="ウェビナーがありません"
          description="動画を登録して開催日時を決めると、友だちが予約して視聴できます。"
          action={
            viewer.canManage ? (
              <LinkButton href={'/admin/webinars/new' as Href} icon="plus">
                最初のウェビナーを作成
              </LinkButton>
            ) : undefined
          }
        />
      ) : (
        <ul className="lc-wb-grid-cards" role="list" aria-label="ウェビナーの一覧">
          {webinars.map((w) => {
            const edit = `/admin/webinars/edit?id=${encodeURIComponent(w.id)}` as Href;
            const schedule = describeSchedule(w.schedule);
            return (
              <li key={w.id} className="lc-wb-card">
                <article className="lc-stack lc-stack--sm" aria-labelledby={`wb-${w.id}`}>
                  <h2 className="lc-wb-card__title" id={`wb-${w.id}`}>
                    <Link href={edit}>{w.title}</Link>
                  </h2>
                  <p>
                    <StatusBadge tone={STATUS_TONE[w.status]}>{STATUS_LABEL[w.status]}</StatusBadge>
                  </p>
                  <dl className="lc-delivery-meta">
                    <dt>開催</dt>
                    <dd>
                      {schedule.length > 0 ? (
                        <ul className="lc-wb-summary">
                          {schedule.map((s) => (
                            <li key={s}>{s}</li>
                          ))}
                        </ul>
                      ) : (
                        '開催枠が未設定です'
                      )}
                    </dd>
                    <dt>URL</dt>
                    <dd>
                      <code>/{w.slug}</code>
                    </dd>
                  </dl>
                  <div className="lc-delivery-actions">
                    <LinkButton href={edit} size="sm" variant="secondary" aria-label={`「${w.title}」の概要・分析を見る`}>
                      概要・分析を見る
                    </LinkButton>
                    {viewer.canManage && (
                      <Button size="sm" variant="tertiary" icon="trash" onClick={() => setDeleting(w)} aria-label={`「${w.title}」を削除`}>
                        削除
                      </Button>
                    )}
                  </div>
                </article>
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmDialog
        open={deleting !== null}
        title="ウェビナーを削除しますか？"
        confirmLabel="削除する"
        danger
        pending={pending === 'delete'}
        onCancel={() => setDeleting(null)}
        onConfirm={remove}
      >
        <p>「{deleting?.title}」と、その視聴の記録、コメント、CTA を削除します。予約も消えます。アップロード済みの動画ファイルは消えません。この操作は取り消せません。</p>
      </ConfirmDialog>
    </div>
  );
}
