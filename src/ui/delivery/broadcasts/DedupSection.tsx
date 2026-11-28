// 複数アカウント重複除外の設定。配信先アカウントの選択、任意のタグ絞り込み、送信元の優先順（上へ・下へのボタン）、
// 重複を除いた送信人数の試算。ドラッグの代わりにボタンで順を変えるので、キーボードだけで操作できる。
import { useState } from 'react';
import { Button } from '../../Button';
import { DataTable } from '../../DataTable';
import { Notification } from '../../feedback';
import { Checkbox, Fieldset, Select } from '../../form';
import { formatNumber, formatRate } from '../format';

export interface DedupAccount {
  id: string;
  name: string;
}

export interface DedupPreviewData {
  totalSelected: number;
  uniqueRecipients: number;
  reduction: number;
  reductionRate: number;
  perAccount: Array<{ accountId: string; accountName: string; selectedCount: number; sendCount: number; excludedToHigherPriority: number }>;
}

export interface DedupSectionProps {
  accounts: DedupAccount[];
  selected: string[];
  /** 優先順。選ばれているものだけが効く */
  order: string[];
  onSelectedChange: (ids: string[]) => void;
  onOrderChange: (ids: string[]) => void;
  tags: Array<{ id: string; name: string }>;
  tagId: string;
  onTagChange: (id: string) => void;
  preview: DedupPreviewData | null;
  previewPending: boolean;
  previewError: string | null;
  error?: string;
}

export function DedupSection({
  accounts,
  selected,
  order,
  onSelectedChange,
  onOrderChange,
  tags,
  tagId,
  onTagChange,
  preview,
  previewPending,
  previewError,
  error,
}: DedupSectionProps) {
  const [announce, setAnnounce] = useState('');
  const nameOf = (id: string) => accounts.find((a) => a.id === id)?.name ?? id;
  const ranked = order.filter((id) => selected.includes(id));

  const toggle = (id: string, checked: boolean) => {
    onSelectedChange(checked ? [...selected, id] : selected.filter((s) => s !== id));
  };

  const move = (id: string, delta: -1 | 1) => {
    const index = ranked.indexOf(id);
    const target = index + delta;
    if (target < 0 || target >= ranked.length) return;
    const nextRanked = [...ranked];
    nextRanked.splice(index, 1);
    nextRanked.splice(target, 0, id);
    // 選ばれていないものの位置は変えず、選ばれているものの席だけを入れ替える
    let cursor = 0;
    onOrderChange(order.map((o) => (selected.includes(o) ? nextRanked[cursor++]! : o)));
    setAnnounce(`${nameOf(id)}を ${target + 1} 番目にしました。`);
  };

  return (
    <div className="lc-stack lc-stack--sm lc-broadcast-dedup">
      {accounts.length === 0 ? (
        <Notification type="warning" title="有効な LINE アカウントがありません" headingLevel={3} announce="none">
          <p>アカウントの画面で、配信先にするアカウントを有効にしてください。</p>
        </Notification>
      ) : (
        <Fieldset label="配信先のアカウント" required error={error} hint="同じ人が複数のアカウントにいる場合、優先順の高いアカウントから1通だけ送ります。">
          {accounts.map((a) => (
            <Checkbox key={a.id} label={a.name} checked={selected.includes(a.id)} onChange={(e) => toggle(a.id, e.target.checked)} />
          ))}
        </Fieldset>
      )}

      {tags.length > 0 && (
        <Select
          label="タグで絞り込み（任意）"
          placeholder="絞り込まない"
          value={tagId}
          onChange={(e) => onTagChange(e.target.value)}
          options={tags.map((t) => ({ value: t.id, label: t.name }))}
        />
      )}

      {ranked.length >= 2 && (
        <div className="lc-stack lc-stack--sm">
          <h3 className="lc-broadcast-dedup__heading">送信元の優先順</h3>
          <p className="lc-broadcast-dedup__hint">上にあるアカウントほど優先します。「上へ」「下へ」で順を変えます。</p>
          <ol className="lc-broadcast-priority" aria-label="送信元の優先順">
            {ranked.map((id, index) => (
              <li key={id} className="lc-broadcast-priority__item">
                <span className="lc-broadcast-priority__rank">{index + 1}</span>
                <span className="lc-broadcast-priority__name">{nameOf(id)}</span>
                <span className="lc-delivery-actions">
                  <Button size="sm" variant="secondary" disabled={index === 0} onClick={() => move(id, -1)} aria-label={`${nameOf(id)}を上へ`}>
                    上へ
                  </Button>
                  <Button size="sm" variant="secondary" disabled={index === ranked.length - 1} onClick={() => move(id, 1)} aria-label={`${nameOf(id)}を下へ`}>
                    下へ
                  </Button>
                </span>
              </li>
            ))}
          </ol>
          <p className="lc-visually-hidden" role="status">
            {announce}
          </p>
        </div>
      )}

      {previewError && (
        <Notification type="error" title="人数を試算できませんでした" headingLevel={3}>
          <p>{previewError}</p>
        </Notification>
      )}
      {ranked.length > 0 && (
        <div className="lc-stack lc-stack--sm" aria-busy={previewPending}>
          <h3 className="lc-broadcast-dedup__heading">重複を除いた送信人数</h3>
          {!preview ? (
            <p role="status">{previewPending ? '人数を計算しています。' : '人数はまだ計算していません。'}</p>
          ) : (
            <>
              <dl className="lc-delivery-meta" aria-live="polite">
                <dt>選んだ人数の合計</dt>
                <dd>{formatNumber(preview.totalSelected)} 人</dd>
                <dt>実際に送る人数</dt>
                <dd>{formatNumber(preview.uniqueRecipients)} 人</dd>
                <dt>削減</dt>
                <dd>
                  {formatNumber(preview.reduction)} 人（{formatRate(preview.reductionRate)}）
                </dd>
              </dl>
              <DataTable
                caption="アカウント別の内訳"
                dense
                rows={preview.perAccount}
                rowKey={(row) => row.accountId}
                columns={[
                  { key: 'name', header: 'アカウント', rowHeader: true, cell: (row) => row.accountName },
                  { key: 'selected', header: '選んだ人数', align: 'end', cell: (row) => formatNumber(row.selectedCount) },
                  { key: 'send', header: '送る人数', align: 'end', cell: (row) => formatNumber(row.sendCount) },
                  { key: 'excluded', header: '優先で除いた人数', align: 'end', cell: (row) => formatNumber(row.excludedToHigherPriority) },
                ]}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}
