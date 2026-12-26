import type { Violation } from './rules.js';

const layerName = (id: string): string =>
  id.replace(/^\w+:/, '').replace(/^src\//, '').split('/')[0] ?? id;

/** What is wrong and what to do about it, for people and agents. */
export function explainViolation(violation: Violation, title: string): string {
  if (violation.type === 'cycle') {
    return violation.members[0]?.startsWith('file:')
      ? 'Файли імпортують один одного по колу, тому порядок їх запуску непередбачуваний.'
      : 'Модулі залежать одне від одного по колу, тому їх не можна змінювати окремо.';
  }
  const from = layerName(violation.from);
  const to = layerName(violation.to);
  switch (violation.rule) {
    case 'layer-direction':
      return `Залежність іде вгору: ${from} не може залежати від ${to}. Передайте потрібне згори через props або параметри.`;
    case 'slice-isolation':
      return `Залежність між модулями одного шару ${from}. Зʼєднайте їх у вищому шарі або винесіть спільне в нижчий.`;
    case 'public-api':
      return 'Імпорт повз index слайса. Додайте потрібне до його index і беріть звідти.';
    case 'shared-public-api':
      return `Імпорт повз index у ${to}. Беріть потрібне через найближчий index.`;
    case 'removed-module':
      return 'Модуль прибрано в чернетці, але його ще використовують. Приберіть і цей звʼязок.';
    default:
      return title;
  }
}
