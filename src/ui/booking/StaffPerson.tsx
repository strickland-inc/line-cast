import type { ReactNode } from 'react';

export interface StaffPersonProps {
  displayName: string;
  name?: string;
  imageUrl?: string | null;
  notes?: ReactNode[];
}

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
