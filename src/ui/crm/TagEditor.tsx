// 友だち1人のタグの付け外し。付いているタグ（「外す」で外す）と、付いていないタグの選択と「追加」。
// 送信先はページの action（`<page>?addTag`・`<page>?removeTag`、本文 friendId・tagId）。成功すると loader が動き直す。
import { useId, useState } from 'react';
import { Button } from '../Button';
import { Notification } from '../feedback';
import { Select } from '../form';
import { Icon } from '../Icon';
import { VisuallyHidden } from '../VisuallyHidden';
import { TagChip } from './TagChip';
import { useCrmAction } from './useCrmAction';

export interface TagOption {
  id: string;
  name: string;
  color?: string | null;
}

export interface TagEditorProps {
  friendId: string;
  friendName: string;
  /** Tags on the friend. */
  tags: TagOption[];
  /** Every tag (for the 「タグを追加」 choices). */
  allTags: TagOption[];
  /** Page path whose actions `addTag` and `removeTag` handle the change, e.g. `/admin/friends`. */
  actionPath: string;
  /** Heading level for 「付いているタグ」. */
  headingLevel?: 2 | 3 | 4;
}

export function TagEditor({ friendId, friendName, tags, allTags, actionPath, headingLevel = 3 }: TagEditorProps) {
  const add = useCrmAction('タグの追加に失敗しました。');
  const remove = useCrmAction('タグの削除に失敗しました。');
  const [choice, setChoice] = useState('');
  const headingId = `tags${useId()}`;
  const Heading = `h${headingLevel}` as const;
  const attached = new Set(tags.map((t) => t.id));
  const candidates = allTags.filter((t) => !attached.has(t.id));
  const error = add.error ?? remove.error;

  return (
    <div className="lc-stack lc-stack--sm">
      {error && (
        <Notification type="error" title="タグを更新できませんでした" headingLevel={headingLevel}>
          <p>{error}</p>
        </Notification>
      )}
      <Heading className="lc-crm-subheading" id={headingId}>
        付いているタグ
      </Heading>
      {tags.length === 0 ? (
        <p className="lc-crm-empty-line">タグは付いていません。</p>
      ) : (
        <ul className="lc-crm-tags" role="list" aria-labelledby={headingId}>
          {tags.map((tag) => (
            <li key={tag.id}>
              <TagChip
                name={tag.name}
                color={tag.color}
                action={
                  <button
                    type="button"
                    className="lc-crm-tag__remove"
                    disabled={remove.pending}
                    onClick={() => void remove.run(`${actionPath}?removeTag`, { friendId, tagId: tag.id })}
                  >
                    <Icon name="close" size={18} />
                    <VisuallyHidden>
                      {friendName}さんから「{tag.name}」を外す
                    </VisuallyHidden>
                  </button>
                }
              />
            </li>
          ))}
        </ul>
      )}
      {candidates.length > 0 ? (
        <form
          className="lc-crm-inline-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!choice) return;
            if (await add.run(`${actionPath}?addTag`, { friendId, tagId: choice })) setChoice('');
          }}
        >
          <Select
            label="タグを追加"
            size="sm"
            placeholder="タグを選んでください"
            options={candidates.map((t) => ({ value: t.id, label: t.name }))}
            value={choice}
            onChange={(e) => setChoice(e.target.value)}
          />
          <Button type="submit" variant="secondary" size="sm" icon="plus" disabled={!choice} loading={add.pending} loadingText="追加中">
            追加
          </Button>
        </form>
      ) : (
        <p className="lc-crm-empty-line">{allTags.length === 0 ? 'タグがまだありません。タグ管理で作成できます。' : '付けられるタグはすべて付いています。'}</p>
      )}
    </div>
  );
}
