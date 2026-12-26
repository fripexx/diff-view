import { isPlanMet, type PlanComparison, type PlanItem } from '@archview/core';
import type { PlanInfo } from './design/design.js';
import { plural } from './text.js';

const SIGNS: Record<PlanItem['type'], string> = {
  'add-module': '+ модуль',
  'remove-module': '- модуль',
  'add-link': '+ звʼязок',
  'remove-link': '- звʼязок',
};

export const formatPlanItem = (item: PlanItem): string =>
  `${SIGNS[item.type]} ${'module' in item ? item.module : `${item.from} → ${item.to}`}`;

export function formatPlans(plans: readonly PlanInfo[], folder: string): string {
  if (plans.length === 0) return 'Збережених планів ще немає';
  const lines = plans.map(({ number, created, base, changes }) => {
    const from = 'ref' in base ? `від ${base.ref}` : 'новий проєкт';
    return `  №${number}  ${created}  ${from}, ${plural(changes, 'зміна', 'зміни', 'змін')}`;
  });
  return ['Збережені плани', ...lines, '', `Папка: ${folder}`].join('\n');
}

export function formatComparison(result: PlanComparison): string {
  const { done, missing, different, extra } = result;
  const section = (title: string, lines: string[]): string[] =>
    lines.length === 0 ? [] : [`${title}: ${lines.length}`, ...lines.map((line) => `  ${line}`), ''];
  return [
    isPlanMet(result) ? 'Гілка робить рівно те, що в плані' : 'Гілка відрізняється від плану',
    '',
    ...section('Не зроблено', missing.map(formatPlanItem)),
    ...section(
      'Зроблено інакше',
      different.map(
        ({ planned, actual }) => `${formatPlanItem(actual)} (у плані: ${formatPlanItem(planned)})`,
      ),
    ),
    ...section('Поза планом', extra.map(formatPlanItem)),
    ...section('Зроблено за планом', done.map(formatPlanItem)),
  ]
    .join('\n')
    .trimEnd();
}
