// 友だち1人の詳細。友だち管理の詳細画面（/admin/friends/:id）と、個別チャットの右の欄で使う。
// 中身は loadFriendPanel()（src/server/crm/admin-views.ts）の戻り値。LINE を呼ぶリッチメニューは、求められたときだけ出す。
import { Suspense, use, useId, useState, type ReactNode } from 'react';
import type { Href } from 'void/routes';
import type { FriendPanel } from '../../server/crm/admin-views';
import { Button, LinkButton } from '../Button';
import { LoadingState, Notification, StatusBadge } from '../feedback';
import { Textarea } from '../form';
import { ChatStatusBadge } from './ChatStatusBadge';
import { FriendAvatar } from './Avatar';
import { displayNameOf, formatCount, formatDate, formatDateTime } from './format';
import { TagEditor, type TagOption } from './TagEditor';
import { useCrmAction } from './useCrmAction';

export type RichMenuState = { ok: true; id: string | null; name: string | null; isDefault: boolean } | { ok: false };

export interface FriendDetailPanelProps {
  panel: FriendPanel;
  allTags: TagOption[];
  /** Page path whose actions handle tag changes (`addTag`, `removeTag`) and, when `notesEditable`, `saveNotes`. */
  actionPath: string;
  /** Heading level of the section titles (2 on its own page, 3 in a side panel under an h2). */
  headingLevel?: 2 | 3;
  notesEditable?: boolean;
  /** Rich menu being read from LINE (a deferred prop), or null when not requested yet. */
  richMenu: Promise<RichMenuState> | null;
  /** Link that asks the page to read the rich menu from LINE. */
  richMenuHref: string;
  /** Extra actions under the profile (e.g. 「チャットを開く」). */
  profileActions?: ReactNode;
}

function Section({ title, level, children }: { title: string; level: 2 | 3 | 4; children: ReactNode }) {
  const id = `sec${useId()}`;
  const Heading = `h${level}` as const;
  return (
    <section className="lc-crm-panel__section" aria-labelledby={id}>
      <Heading className="lc-crm-panel__title" id={id}>
        {title}
      </Heading>
      {children}
    </section>
  );
}

function valueText(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (Array.isArray(value)) return value.map(valueText).join('、');
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'boolean') return value ? 'はい' : 'いいえ';
  return String(value);
}

function NotesEditor({ friendId, notes, actionPath, level }: { friendId: string; notes: string | null; actionPath: string; level: 2 | 3 | 4 }) {
  const [value, setValue] = useState(notes ?? '');
  const [saved, setSaved] = useState(false);
  const save = useCrmAction('メモの保存に失敗しました。');
  return (
    <form
      className="lc-stack lc-stack--sm"
      onSubmit={async (event) => {
        event.preventDefault();
        setSaved(false);
        if (await save.run(`${actionPath}?saveNotes`, { friendId, notes: value })) setSaved(true);
      }}
    >
      {save.error && (
        <Notification type="error" title="メモを保存できませんでした" headingLevel={level}>
          <p>{save.error}</p>
        </Notification>
      )}
      <Textarea
        label="メモの内容"
        hint="スタッフだけが見るメモです。友だちには送られません。"
        rows={4}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setSaved(false);
        }}
      />
      <div className="lc-cluster lc-cluster--sm">
        <Button type="submit" variant="secondary" size="sm" loading={save.pending} loadingText="保存中">
          メモを保存
        </Button>
        <span role="status" className="lc-crm-saved">
          {saved ? '保存しました' : ''}
        </span>
      </div>
    </form>
  );
}

function RichMenuValue({ richMenu }: { richMenu: Promise<RichMenuState> }) {
  const value = use(richMenu);
  if (!value.ok) return <p className="lc-crm-empty-line">LINE から読み込めませんでした。</p>;
  if (!value.id) return <p className="lc-crm-empty-line">未設定</p>;
  return (
    <p>
      {value.name ?? value.id}
      {value.isDefault && <span className="lc-crm-profile__meta">（デフォルト）</span>}
    </p>
  );
}

export function FriendDetailPanel({
  panel,
  allTags,
  actionPath,
  headingLevel = 2,
  notesEditable,
  richMenu,
  richMenuHref,
  profileActions,
}: FriendDetailPanelProps) {
  const { friend, mileage, chat } = panel;
  const level = headingLevel;
  const sub = (headingLevel + 1) as 3 | 4;
  const metadata = Object.entries(friend.metadata ?? {});
  const submissions = friend.formSubmissions ?? [];

  return (
    <div className="lc-crm-panel">
      <Section title="プロフィール" level={level}>
        <div className="lc-crm-profile">
          <FriendAvatar name={friend.displayName} pictureUrl={friend.pictureUrl} size="lg" />
          <div className="lc-crm-profile__text">
            <p className="lc-crm-profile__name">{displayNameOf(friend.displayName)}</p>
            <p className="lc-crm-profile__meta">登録日 {formatDate(friend.createdAt)}</p>
            {!friend.isFollowing && <StatusBadge tone="danger" icon="blocked">ブロック / 退会</StatusBadge>}
          </div>
        </div>
        <dl className="lc-crm-dl">
          <div>
            <dt>LINE ユーザー ID</dt>
            <dd className="lc-crm-mono">{friend.lineUserId}</dd>
          </div>
          {friend.refCode && (
            <div>
              <dt>流入コード</dt>
              <dd>{friend.refCode}</dd>
            </div>
          )}
          {friend.statusMessage && (
            <div>
              <dt>ステータスメッセージ</dt>
              <dd>{friend.statusMessage}</dd>
            </div>
          )}
        </dl>
        {profileActions}
      </Section>

      <Section title="マイル" level={level}>
        {mileage ? (
          <>
            <p className="lc-crm-profile__meta">{mileage.programName}</p>
            <dl className="lc-crm-dl lc-crm-dl--inline">
              <div>
                <dt>利用可能</dt>
                <dd>{formatCount(mileage.available)} マイル</dd>
              </div>
              <div>
                <dt>確定待ち</dt>
                <dd>{formatCount(mileage.pending)} マイル</dd>
              </div>
            </dl>
            {mileage.history.length === 0 ? (
              <p className="lc-crm-empty-line">マイルの履歴はありません。</p>
            ) : (
              <ul className="lc-crm-history" role="list" aria-label="マイルの履歴（新しい順に3件）">
                {mileage.history.map((h) => (
                  <li key={h.id}>
                    <span>{h.reason || '—'}</span>
                    <span className="lc-crm-history__amount">
                      {h.amount > 0 ? '+' : ''}
                      {formatCount(h.amount)}
                      {h.status === 'pending' ? '（確定待ち）' : ''}
                    </span>
                    <span className="lc-crm-history__time">{formatDateTime(h.occurredAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <p className="lc-crm-empty-line">マイルを読み込めませんでした。</p>
        )}
      </Section>

      <Section title="対応状況" level={level}>
        <ChatStatusBadge status={chat.status} />
      </Section>

      <Section title="個別メモ" level={level}>
        {notesEditable ? (
          <NotesEditor key={friend.id} friendId={friend.id} notes={chat.notes} actionPath={actionPath} level={sub} />
        ) : chat.notes ? (
          <p className="lc-crm-notes">{chat.notes}</p>
        ) : (
          <p className="lc-crm-empty-line">メモはありません。個別チャットで書けます。</p>
        )}
      </Section>

      <Section title="タグ" level={level}>
        <TagEditor
          friendId={friend.id}
          friendName={displayNameOf(friend.displayName)}
          tags={friend.tags}
          allTags={allTags}
          actionPath={actionPath}
          headingLevel={sub}
        />
      </Section>

      <Section title="リッチメニュー" level={level}>
        {richMenu === null ? (
          <LinkButton href={richMenuHref as Href} variant="secondary" size="sm" icon="refresh">
            LINE から読み込む
          </LinkButton>
        ) : (
          <Suspense fallback={<LoadingState label="LINE から読み込み中" />}>
            <RichMenuValue richMenu={richMenu} />
          </Suspense>
        )}
      </Section>

      <Section title="友だち情報" level={level}>
        {metadata.length === 0 ? (
          <p className="lc-crm-empty-line">登録された情報はありません。</p>
        ) : (
          <dl className="lc-crm-dl">
            {metadata.map(([key, value]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{valueText(value)}</dd>
              </div>
            ))}
          </dl>
        )}
      </Section>

      <Section title="フォーム回答" level={level}>
        {submissions.length === 0 ? (
          <p className="lc-crm-empty-line">フォームの回答はありません。</p>
        ) : (
          <ul className="lc-crm-submissions" role="list">
            {submissions.map((s) => {
              const entries = Object.entries(s.data ?? {}).filter(([k]) => !k.startsWith('_'));
              return (
                <li key={s.id} className="lc-crm-submission">
                  <p className="lc-crm-submission__title">
                    {s.formName}
                    <span className="lc-crm-profile__meta"> {formatDateTime(s.createdAt)}</span>
                  </p>
                  {entries.length > 0 && (
                    <dl className="lc-crm-dl">
                      {entries.map(([k, v]) => (
                        <div key={k}>
                          <dt>{k}</dt>
                          <dd>{valueText(v)}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Section>
    </div>
  );
}
