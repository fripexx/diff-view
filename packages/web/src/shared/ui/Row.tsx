import type { ReactNode } from 'react';
import { classNames } from '@/shared/lib';

interface RowProps {
  icon: ReactNode;
  children: ReactNode;
  /** On the right. */
  extra?: ReactNode;
  isGrowing?: boolean;
  note?: ReactNode;
  title?: string;
  onClick: () => void;
}

/** A line of a boxed list that leads somewhere. */
export function Row({ icon, children, extra, isGrowing = false, note, title, onClick }: RowProps) {
  return (
    <button className="row" onClick={onClick} title={title}>
      {icon}
      <code>{children}</code>
      <em className={classNames(isGrowing && 'p')}>{extra}</em>
      {note !== undefined && <small>{note}</small>}
    </button>
  );
}
