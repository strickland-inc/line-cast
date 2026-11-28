import { Fragment, useState } from 'react';
import { Icon } from '../Icon';
import { StatusBadge } from '../feedback';
import { VisuallyHidden } from '../VisuallyHidden';
import { formatJstDate } from '../booking/format';

export interface UserMembership {
  accountId: string;
  accountName: string;
  lineUserId: string;
  isFollowing: boolean;
  joinedAt: string;
  friendId: string;
}

export interface UnifiedUser {
  identityKey: string;
  identityKeyKind: 'url_token' | 'uid' | 'solo';
  displayName: string | null;
  accounts: UserMembership[];
  xUsername: string | null;
  emails: string[];
  phones: string[];
  isDuplicate: boolean;
}

const KIND_LABEL: Record<UnifiedUser['identityKeyKind'], string> = {
  url_token: 'url_token（LINE の画像 URL のトークン）',
  uid: 'uid（ユーザーとして結び付け済み）',
  solo: 'solo（1アカウントだけ）',
};

function shortKey(key: string): string {
  return key.length > 12 ? `${key.slice(0, 8)}...` : key;
}

function firstAndMore(values: string[]): string {
  if (values.length === 0) return '—';
  return values.length > 1 ? `${values[0]} ほか${values.length - 1}件` : values[0]!;
}

/**
 * One row per person. 「詳細」 toggles a detail row below (button with
 * aria-expanded / aria-controls), so the table stays a real table for screen readers.
 */
export function UsersTable({ rows }: { rows: UnifiedUser[] }) {
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="lc-table" role="region" aria-labelledby="users-caption" tabIndex={0}>
      <table className="lc-table__table">
        <caption id="users-caption" className="lc-table__caption lc-visually-hidden">
          アカウントをまたいでまとめたユーザー
        </caption>
        <thead>
          <tr>
            <th scope="col" className="lc-table__th">表示名</th>
            <th scope="col" className="lc-table__th">識別子</th>
            <th scope="col" className="lc-table__th">登録アカウント</th>
            <th scope="col" className="lc-table__th">X</th>
            <th scope="col" className="lc-table__th">メール</th>
            <th scope="col" className="lc-table__th">電話</th>
            <th scope="col" className="lc-table__th">詳細</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr className="lc-table__empty">
              <td colSpan={7}>該当するユーザーはいません。</td>
            </tr>
          ) : (
            rows.map((row) => {
              const expanded = open.has(row.identityKey);
              const detailId = `user-detail-${row.identityKey.replace(/[^A-Za-z0-9_-]/g, '_')}`;
              const name = row.displayName || '名前未取得';
              return (
                <Fragment key={row.identityKey}>
                  <tr>
                    <th scope="row" className="lc-table__cell">
                      {name}
                      {row.isDuplicate && (
                        <>
                          {' '}
                          <StatusBadge tone="warning">重複</StatusBadge>
                        </>
                      )}
                    </th>
                    <td className="lc-table__cell lc-settings-mono">{shortKey(row.identityKey)}</td>
                    <td className="lc-table__cell">
                      <ul className="lc-settings-chips" aria-label={`${name}の登録アカウント`}>
                        {row.accounts.map((a) => (
                          <li key={a.friendId}>
                            <StatusBadge tone={a.isFollowing ? 'info' : 'neutral'} icon={a.isFollowing ? 'check' : 'blocked'}>
                              {a.accountName}
                              {!a.isFollowing && '（ブロック）'}
                            </StatusBadge>
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td className="lc-table__cell">{row.xUsername ? `@${row.xUsername}` : '—'}</td>
                    <td className="lc-table__cell">{firstAndMore(row.emails)}</td>
                    <td className="lc-table__cell">{firstAndMore(row.phones)}</td>
                    <td className="lc-table__cell">
                      <button
                        type="button"
                        className="lc-settings-disclosure"
                        aria-expanded={expanded}
                        aria-controls={detailId}
                        onClick={() => toggle(row.identityKey)}
                      >
                        <Icon name={expanded ? 'chevron-down' : 'chevron-right'} size={20} />
                        {expanded ? '閉じる' : '開く'}
                        <VisuallyHidden>（{name}の詳細）</VisuallyHidden>
                      </button>
                    </td>
                  </tr>
                  <tr id={detailId} hidden={!expanded} className="lc-settings-detail-row">
                    <td colSpan={7} className="lc-table__cell">
                      <div className="lc-settings-detail">
                        <section aria-label={`${name}の登録アカウント詳細`}>
                          <h3 className="lc-settings-detail__title">登録アカウント詳細</h3>
                          <ul className="lc-settings-detail__list">
                            {row.accounts.map((a) => (
                              <li key={a.friendId}>
                                <span className="lc-settings-strong">{a.accountName}</span>
                                ：{a.isFollowing ? 'フォロー中' : 'フォロー解除またはブロック'}・登録 {formatJstDate(a.joinedAt)}
                                <br />
                                <span className="lc-settings-mono">LINE userId {a.lineUserId}</span>
                              </li>
                            ))}
                          </ul>
                        </section>
                        <section aria-label={`${name}の連絡先`}>
                          <h3 className="lc-settings-detail__title">メールと電話（フォーム回答から）</h3>
                          <p>メール：{row.emails.length ? row.emails.join('、') : 'なし'}</p>
                          <p>電話：{row.phones.length ? row.phones.join('、') : 'なし'}</p>
                        </section>
                        <section aria-label={`${name}の識別子`}>
                          <h3 className="lc-settings-detail__title">識別子</h3>
                          <p className="lc-settings-mono lc-settings-break">{row.identityKey}</p>
                          <p>種類：{KIND_LABEL[row.identityKeyKind]}</p>
                        </section>
                      </div>
                    </td>
                  </tr>
                </Fragment>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
