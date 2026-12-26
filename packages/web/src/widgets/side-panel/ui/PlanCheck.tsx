import type { PlanItem } from '@archview/core';
import type { PlanComparison, PlanInfo } from '@archview/server';
import { useEffect, useState } from 'react';
import { describePlan, fetchComparison, fetchPlans, operationTitle } from '@/entities/design';
import { StatusMark, type Project } from '@/entities/review';
import { Icon } from '@/shared/ui';
import { openModule } from '../model/navigate';

const NO_PLAN = 0;

const WORDS: Record<PlanItem['type'], string> = {
  'add-module': 'новий модуль',
  'remove-module': 'модуль прибрано',
  'add-link': 'новий звʼязок',
  'remove-link': 'звʼязок прибрано',
};

interface GroupProps {
  project: Project;
  title: string;
  items: { item: PlanItem; note?: string }[];
  isFine?: boolean;
}

function Group({ project, title, items, isFine = false }: GroupProps) {
  if (items.length === 0) return null;
  const open = (item: PlanItem): void => {
    const name = 'module' in item ? item.module : item.from;
    const module = [...project.modules.values()].find(({ short }) => short === name);
    if (module) openModule(project, module.id);
  };
  const rows = items.map(({ item, note }) => (
    <button className="row" key={`${item.type} ${operationTitle(item)}`} onClick={() => open(item)}>
      {isFine ? (
        <Icon name="check-circle-fill" className="i-added" />
      ) : (
        <StatusMark status="changed" />
      )}
      <code>{operationTitle(item)}</code>
      <em />
      <small>{note ?? WORDS[item.type]}</small>
    </button>
  ));
  if (isFine) {
    return (
      <details className="more">
        <summary>
          {title}: {items.length}
        </summary>
        <div className="box">{rows}</div>
      </details>
    );
  }
  return (
    <>
      <h2>
        {title}: {items.length}
      </h2>
      <div className="box">{rows}</div>
    </>
  );
}

/** Tells whether a branch did what a saved plan says. */
export function PlanCheck({ project }: { project: Project }) {
  const [plans, setPlans] = useState<PlanInfo[]>([]);
  const [number, setNumber] = useState(NO_PLAN);
  const [result, setResult] = useState<PlanComparison | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isCurrent = true;
    // Without plans there is nothing to compare with, so a failure here is not worth a message.
    fetchPlans().then(
      (library) => isCurrent && setPlans(library.plans),
      () => {},
    );
    return () => {
      isCurrent = false;
    };
  }, []);

  const review = project.data.id;
  useEffect(() => {
    setResult(null);
    setError(null);
    if (number === NO_PLAN) return undefined;
    let isCurrent = true;
    fetchComparison(review, number).then(
      (found) => isCurrent && setResult(found),
      (reason: Error) => isCurrent && setError(reason.message),
    );
    return () => {
      isCurrent = false;
    };
  }, [review, number]);

  if (plans.length === 0) return null;
  const isMet = result && result.missing.length + result.different.length + result.extra.length === 0;
  return (
    <>
      <h2>План і факт</h2>
      <select
        className="field"
        aria-label="План, з яким порівняти гілку"
        value={number}
        onChange={(event) => setNumber(Number(event.target.value))}
      >
        <option value={NO_PLAN}>Не порівнювати</option>
        {[...plans].reverse().map((plan) => (
          <option key={plan.number} value={plan.number}>
            План №{plan.number}, {describePlan(plan)}
          </option>
        ))}
      </select>
      {error !== null && <p className="err">{error}</p>}
      {result && (
        <>
          <p className={isMet ? 't-added' : undefined} role="status">
            {isMet ? 'Гілка робить рівно те, що в плані.' : 'Гілка відрізняється від плану.'}
          </p>
          <Group
            {...{ project, title: 'Не зроблено' }}
            items={result.missing.map((item) => ({ item }))}
          />
          <Group
            {...{ project, title: 'Зроблено інакше' }}
            items={result.different.map(({ planned, actual }) => ({
              item: actual,
              note: `у плані: ${operationTitle(planned)}`,
            }))}
          />
          <Group
            {...{ project, title: 'Поза планом' }}
            items={result.extra.map((item) => ({ item }))}
          />
          <Group
            {...{ project, title: 'Зроблено за планом', isFine: true }}
            items={result.done.map((item) => ({ item }))}
          />
        </>
      )}
    </>
  );
}
