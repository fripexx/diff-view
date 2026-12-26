import type { Status } from '@/shared/scene';
import { Icon, type IconName } from '@/shared/ui';

export const STATUS_WORDS: Record<Status, string> = {
  added: 'новий',
  changed: 'змінений',
  removed: 'видалений',
  moved: 'переміщений',
};

const ICONS: Record<Status | 'bad', IconName> = {
  added: 'diff-added',
  changed: 'diff-modified',
  removed: 'diff-removed',
  moved: 'diff-renamed',
  bad: 'x-circle-fill',
};

interface StatusMarkProps {
  status: Status | 'bad' | null;
  /** Shown when nothing has happened. */
  otherwise?: 'file' | 'module';
}

/** The same signs as in a list of files on GitHub. */
export function StatusMark({ status, otherwise }: StatusMarkProps) {
  if (status !== null) return <Icon name={ICONS[status]} className={`i-${status}`} />;
  if (otherwise === 'module') return <Icon name="file-directory-fill" className="dir" />;
  return otherwise === 'file' ? <Icon name="file" className="i-" /> : <span />;
}
