import type { BranchList } from '@archview/server';
import { useRef, useState } from 'react';
import { fetchBranches } from '@/entities/review';
import { Icon, Popover } from '@/shared/ui';
import { openReview, useReview } from '../model/store';

interface BranchPickerProps {
  side: 'base' | 'head';
}

const dates = new Intl.DateTimeFormat('uk', { day: 'numeric', month: 'long', year: 'numeric' });

/** Name of a compared branch; a click opens the list of all branches. */
export function BranchPicker({ side }: BranchPickerProps) {
  const { base, head } = useReview();
  const [list, setList] = useState<BranchList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const current = side === 'base' ? base : head;

  const load = (): void => {
    setQuery('');
    setError(null);
    field.current?.focus();
    fetchBranches(base).then(setList, (reason: Error) => setError(reason.message));
  };
  const pick = (name: string, close: () => void): void => {
    close();
    void openReview(side === 'base' ? name : base, side === 'base' ? head : name);
  };

  const found = (list?.branches ?? []).filter(({ name }) =>
    name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <Popover
      label={side === 'base' ? 'З чим порівнювати' : 'Яку гілку показати'}
      trigger={(props) => (
        <button
          {...props}
          className="br"
          title={side === 'base' ? 'З чим порівнювати' : 'Яку гілку показати'}
        >
          <span>{current}</span>
          <Icon name="triangle-down" />
        </button>
      )}
      onOpen={load}
    >
      {(close) => (
        <>
          <h3>{side === 'base' ? 'З чим порівнювати' : 'Яку гілку показати'}</h3>
          <input
            ref={field}
            className="field"
            type="search"
            placeholder="Знайти гілку"
            aria-label="Знайти гілку"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {error !== null && <p className="err pad">{error}</p>}
          {list === null && error === null && <p className="soft pad">Читаю гілки…</p>}
          <div className="menu">
            {found.map(({ name, date, subject, merged }) => (
              <button
                key={name}
                role="menuitemradio"
                aria-checked={name === current}
                onClick={() => pick(name, close)}
              >
                <Icon name="check" />
                <code>{name}</code>
                <small className="cut">
                  {dates.format(new Date(date))}
                  {side === 'head' && merged && name !== base ? ', уже влито' : ''}, {subject}
                </small>
              </button>
            ))}
            {list !== null && found.length === 0 && <p className="soft pad">Такої гілки немає.</p>}
          </div>
        </>
      )}
    </Popover>
  );
}
