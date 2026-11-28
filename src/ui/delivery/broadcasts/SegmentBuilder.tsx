// セグメント条件の編集。AND か OR と、ルールの並び。条件を変えると 500 ミリ秒待って該当人数（追従中だけ）を数える。
// 「適用」で配信に保存し、送信は保存した条件で届ける。
import { useEffect, useRef, useState } from 'react';
import { Button } from '../../Button';
import { Notification } from '../../feedback';
import { RadioGroup, Select, TextField } from '../../form';
import { formatNumber } from '../format';
import { useRunAction } from '../useRunAction';

export type SegmentRuleType = 'tag_exists' | 'tag_not_exists' | 'metadata_equals' | 'metadata_not_equals' | 'is_following' | 'ref_code';

export interface SegmentRule {
  type: SegmentRuleType;
  value: string | boolean | { key: string; value: string };
}

export interface SegmentConditionData {
  operator: 'AND' | 'OR';
  rules: SegmentRule[];
}

export const RULE_LABEL: Record<SegmentRuleType, string> = {
  tag_exists: 'タグあり',
  tag_not_exists: 'タグなし',
  metadata_equals: 'メタデータ一致',
  metadata_not_equals: 'メタデータ不一致',
  is_following: 'フォロー中のみ',
  ref_code: '流入元コード一致',
};

/** 保存した条件を、1行の文にする */
export function describeConditions(condition: SegmentConditionData | null, tagName: (id: string) => string): string {
  if (!condition || condition.rules.length === 0) return '条件なし';
  const parts = condition.rules.map((rule) => {
    const label = RULE_LABEL[rule.type] ?? rule.type;
    if (rule.type === 'tag_exists' || rule.type === 'tag_not_exists') return `${label}（${tagName(String(rule.value))}）`;
    if (rule.type === 'metadata_equals' || rule.type === 'metadata_not_equals') {
      const v = rule.value as { key: string; value: string };
      return `${label}（${v.key} = ${v.value}）`;
    }
    if (rule.type === 'ref_code') return `${label}（${String(rule.value)}）`;
    return label;
  });
  return parts.join(condition.operator === 'AND' ? ' かつ ' : ' または ');
}

interface Draft {
  key: number;
  type: SegmentRuleType;
  tagId: string;
  metaKey: string;
  metaValue: string;
  text: string;
}

let nextKey = 1;

function toDraft(rule?: SegmentRule): Draft {
  const base: Draft = { key: nextKey++, type: rule?.type ?? 'tag_exists', tagId: '', metaKey: '', metaValue: '', text: '' };
  if (!rule) return base;
  if (rule.type === 'tag_exists' || rule.type === 'tag_not_exists') return { ...base, tagId: String(rule.value) };
  if (rule.type === 'metadata_equals' || rule.type === 'metadata_not_equals') {
    const v = rule.value as { key: string; value: string };
    return { ...base, metaKey: v.key, metaValue: v.value };
  }
  if (rule.type === 'ref_code') return { ...base, text: String(rule.value) };
  return base;
}

function toRule(d: Draft): SegmentRule | null {
  switch (d.type) {
    case 'tag_exists':
    case 'tag_not_exists':
      return d.tagId ? { type: d.type, value: d.tagId } : null;
    case 'metadata_equals':
    case 'metadata_not_equals':
      return d.metaKey.trim() ? { type: d.type, value: { key: d.metaKey.trim(), value: d.metaValue } } : null;
    case 'ref_code':
      return d.text.trim() ? { type: d.type, value: d.text.trim() } : null;
    case 'is_following':
      return { type: 'is_following', value: true };
  }
}

export interface SegmentBuilderProps {
  broadcastId: string;
  /** 人数を数えるアカウント。送信と同じく、その配信のアカウントの友だちだけ */
  accountId: string | null;
  saved: SegmentConditionData | null;
  tags: Array<{ id: string; name: string }>;
  onCancel: () => void;
  onApply: (conditions: SegmentConditionData | null) => Promise<boolean>;
  applying: boolean;
}

export function SegmentBuilder({ accountId, saved, tags, onCancel, onApply, applying }: SegmentBuilderProps) {
  const [operator, setOperator] = useState<'AND' | 'OR'>(saved?.operator ?? 'AND');
  const [drafts, setDrafts] = useState<Draft[]>(() => (saved?.rules.length ? saved.rules.map(toDraft) : []));
  const [incomplete, setIncomplete] = useState(false);
  const count = useRunAction();
  const [total, setTotal] = useState<number | null>(null);
  const latest = useRef(0);

  const rules = drafts.map(toRule);
  const complete = rules.every((r): r is SegmentRule => r !== null);
  const conditions: SegmentConditionData = { operator, rules: rules.filter((r): r is SegmentRule => r !== null) };
  const signature = JSON.stringify([conditions, complete]);

  useEffect(() => {
    if (!complete) {
      setTotal(null);
      return;
    }
    const seq = ++latest.current;
    const timer = setTimeout(async () => {
      const res = await count.run('count', '/admin/broadcasts?countSegment', { data: { conditions, accountId } });
      const result = res?.result as { kind?: string; count?: number } | undefined;
      if (seq === latest.current && result?.kind === 'segmentCount' && typeof result.count === 'number') setTotal(result.count);
    }, 500);
    return () => clearTimeout(timer);
    // signature が条件の全部を表す
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, accountId]);

  const update = (key: number, patch: Partial<Draft>) => setDrafts((list) => list.map((d) => (d.key === key ? { ...d, ...patch } : d)));

  const apply = async () => {
    if (!complete) {
      setIncomplete(true);
      return;
    }
    setIncomplete(false);
    await onApply(conditions.rules.length > 0 ? conditions : null);
  };

  return (
    <div className="lc-stack lc-segment">
      <RadioGroup
        label="ルールの組み合わせ"
        name="segment-operator"
        inline
        value={operator}
        onChange={(v) => setOperator(v as 'AND' | 'OR')}
        options={[
          { value: 'AND', label: 'すべてに合う（AND）' },
          { value: 'OR', label: 'どれかに合う（OR）' },
        ]}
      />
      {drafts.length === 0 && <p>ルールがありません。追加しないと、対象のすべてに送ります。</p>}
      <ul className="lc-segment__rules" role="list" aria-label="ルール">
        {drafts.map((d, index) => (
          <li key={d.key} className="lc-segment__rule">
            <Select
              label={`ルール ${index + 1} の種類`}
              value={d.type}
              onChange={(e) => update(d.key, { type: e.target.value as SegmentRuleType })}
              options={(Object.keys(RULE_LABEL) as SegmentRuleType[]).map((t) => ({ value: t, label: RULE_LABEL[t] }))}
            />
            {(d.type === 'tag_exists' || d.type === 'tag_not_exists') && (
              <Select
                label={`ルール ${index + 1} のタグ`}
                placeholder="選んでください"
                value={d.tagId}
                error={incomplete && !d.tagId ? 'タグを選んでください。' : undefined}
                onChange={(e) => update(d.key, { tagId: e.target.value })}
                options={tags.map((t) => ({ value: t.id, label: t.name }))}
              />
            )}
            {(d.type === 'metadata_equals' || d.type === 'metadata_not_equals') && (
              <>
                <TextField
                  label={`ルール ${index + 1} のキー`}
                  value={d.metaKey}
                  error={incomplete && !d.metaKey.trim() ? 'キーを入力してください。' : undefined}
                  onChange={(e) => update(d.key, { metaKey: e.target.value })}
                />
                <TextField label={`ルール ${index + 1} の値`} value={d.metaValue} onChange={(e) => update(d.key, { metaValue: e.target.value })} />
              </>
            )}
            {d.type === 'ref_code' && (
              <TextField
                label={`ルール ${index + 1} の流入元コード`}
                value={d.text}
                error={incomplete && !d.text.trim() ? '流入元コードを入力してください。' : undefined}
                onChange={(e) => update(d.key, { text: e.target.value })}
              />
            )}
            <Button size="sm" variant="tertiary" icon="trash" onClick={() => setDrafts((list) => list.filter((x) => x.key !== d.key))} aria-label={`ルール ${index + 1} を削除`}>
              削除
            </Button>
          </li>
        ))}
      </ul>
      <div>
        <Button size="sm" variant="secondary" icon="plus" onClick={() => setDrafts((list) => [...list, toDraft()])}>
          ルールを追加
        </Button>
      </div>
      {count.error && (
        <Notification type="error" title="人数を数えられませんでした" headingLevel={4}>
          <p>{count.error}</p>
        </Notification>
      )}
      <p className="lc-segment__count" role="status" aria-live="polite">
        {!complete
          ? 'ルールの値を入力すると、該当する人数を表示します。'
          : count.pending
            ? '人数を数えています。'
            : total === null
              ? ''
              : `該当する友だち（追従中）：${formatNumber(total)} 人`}
      </p>
      <div className="lc-delivery-actions">
        <Button onClick={apply} loading={applying}>
          適用
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          キャンセル
        </Button>
      </div>
    </div>
  );
}
