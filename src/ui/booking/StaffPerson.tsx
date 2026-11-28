import type { ReactNode } from 'react';

export interface StaffPersonProps {
  displayName: string;
  /** 内部名。表示名と違うときだけ出す */
  name?: string;
  imageUrl?: string | null;
  /** 名前の下に出す補足（「指名なし枠」「無効」など）。色だけで伝えない */
  notes?: ReactNode[];
}

/** スタッフの丸い画像（無ければ頭文字）と名前。画像は飾りなので alt は空 */
export function StaffPerson({ displayName, name, imageUrl, notes = [] }: StaffPersonProps) {
  const shownNotes = [...(name && name !== displayName ? [`内部名: ${name}`] : []), ...notes];
  return (
    <span className="lc-bstaff-person">
      {imageUrl ? (
        <img className="lc-bstaff-person__avatar" src={imageUrl} alt="" width={40} height={40} />
      ) : (
        <span className="lc-bstaff-person__avatar lc-bstaff-person__avatar--initial" aria-hidden="true">
          {Array.from(displayName)[0] ?? ''}
        </span>
      )}
      <span className="lc-bstaff-person__text">
        <span className="lc-bstaff-person__name">{displayName}</span>
        {shownNotes.map((note, i) => (
          <span key={i} className="lc-bstaff-person__note">
            {note}
          </span>
        ))}
      </span>
    </span>
  );
}
