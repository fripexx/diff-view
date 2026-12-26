import type { Targets } from '@archview/server';
import { useEffect, useState } from 'react';
import { fetchTargets } from '@/entities/design';
import { useDraft } from '../model/store';

const NOTHING: Targets = [];

/** Asks which rules a link would break; the same engine answers that checks real code. */
export function useTargets(module: string, isNeeded = true): Targets {
  const revision = useDraft((state) => state.draft?.revision);
  const [targets, setTargets] = useState<Targets>(NOTHING);
  useEffect(() => {
    if (!isNeeded) return undefined;
    let isCurrent = true;
    fetchTargets(module).then(
      (found) => isCurrent && setTargets(found),
      () => isCurrent && setTargets(NOTHING),
    );
    return () => {
      isCurrent = false;
      setTargets(NOTHING);
    };
  }, [module, revision, isNeeded]);
  return targets;
}

interface TargetSelectProps {
  id: string;
  targets: Targets;
  /** Already chosen ones. */
  except?: readonly string[];
  onPick: (module: string) => void;
}

/** Modules to depend on: the allowed ones apart from those that would break a rule. */
export function TargetSelect({ id, targets, except = [], onPick }: TargetSelectProps) {
  const free = targets.filter((target) => !except.includes(target.module));
  const groups = [
    ['Дозволено', free.filter((target) => target.breaks.length === 0)],
    ['Порушить правило', free.filter((target) => target.breaks.length > 0)],
  ] as const;
  return (
    <select id={id} value="" onChange={(event) => event.target.value && onPick(event.target.value)}>
      <option value="">Додати залежність</option>
      {groups.map(
        ([title, items]) =>
          items.length > 0 && (
            <optgroup key={title} label={title}>
              {items.map(({ module }) => (
                <option key={module} value={module}>
                  {module}
                </option>
              ))}
            </optgroup>
          ),
      )}
    </select>
  );
}
