import type { Review } from '@archview/analyzer';
import { MOVE_THRESHOLD, type EdgeChange, type NodeChange, type Rule } from '@archview/core';
import { formatByRule, formatUnused } from './check-summary.js';
import { inFiles, inLines, number, pathOf } from './text.js';

const STATUSES = { added: '+', removed: '-', changed: '~', moved: '»' } as const;
const LIMIT = 40;

const signed = (value: number): string => (value > 0 ? `+${number(value)}` : `${value}`);
const percent = (share: number): string => `${Math.round(share * 100)}%`;
const short = (commit: string): string => commit.slice(0, 7);

function formatNode({ status, before, after, similarity, contentChanged }: NodeChange): string {
  const mark = STATUSES[status];
  const state = after ?? before;
  if (!before || !after) return `${mark} ${state?.path} (${inLines(state?.loc ?? 0)})`;
  const loc = after.loc - before.loc;
  const size = !contentChanged ? '' : loc === 0 ? 'рядків стільки ж' : `рядків ${signed(loc)}`;
  if (status !== 'moved') return `${mark} ${after.path} (${size})`;
  const guess = `ймовірно, збіг ${percent(similarity ?? 0)}`;
  return `${mark} ${before.path} → ${after.path} (${[guess, size].filter(Boolean).join(', ')})`;
}

function formatEdge({ from, to, status, before, after }: EdgeChange): string {
  const count =
    before && after && before.imports !== after.imports
      ? `${before.imports} → ${after.imports}`
      : `${(after ?? before)?.imports}`;
  const types = before && after && before.imports === after.imports ? ', змінився вид імпорту' : '';
  return `${STATUSES[status]} ${pathOf(from)} → ${pathOf(to)} (імпортів ${count}${types})`;
}

function section(title: string, items: string[]): string[] {
  if (items.length === 0) return [];
  const hidden = items.length - LIMIT;
  return [
    '',
    `${title}: ${number(items.length)}`,
    ...items.slice(0, LIMIT).map((item) => `  ${item}`),
    ...(hidden > 0 ? [`  … ще ${number(hidden)}, повний список у JSON (--out)`] : []),
  ];
}

export function formatReview(review: Review, rules: readonly Rule[]): string {
  const { source, diff, violations, exclusions, otherFiles } = review;
  const { before, after } = diff.size;
  const lines = [
    `Порівняння: ${source.head.ref} (${short(source.head.commit)}) зі спільним предком з ${source.base.ref} (${short(source.mergeBase)})`,
  ];
  if (source.head.commit === source.mergeBase) {
    lines.push(`Нових комітів відносно ${source.base.ref} немає.`);
    if (source.beforeMerge !== null) {
      lines.push(`Гілку вже влито. Щоб побачити її зміни, додай --base ${short(source.beforeMerge)}`);
    }
  }
  lines.push(
    `Код: ${inFiles(before.files)} → ${number(after.files)}, ${inLines(before.loc)} → ${number(after.loc)} (${signed(after.loc - before.loc)})`,
    `Тести: ${inFiles(before.testFiles)} → ${number(after.testFiles)}, ${inLines(before.testLoc)} → ${number(after.testLoc)}`,
  );
  if (exclusions.onlyInBase.length + exclusions.onlyInHead.length > 0) {
    lines.push(
      'Правила виключення змінилися. Обидві версії проскановано за новими:',
      ...exclusions.onlyInHead.map((rule) => `  + ${rule}`),
      ...exclusions.onlyInBase.map((rule) => `  - ${rule}`),
    );
  }

  const nodes = (...kinds: NodeChange['kind'][]): string[] =>
    diff.nodes.filter((node) => kinds.includes(node.kind)).map(formatNode);
  lines.push(
    ...section('Шари і слайси', nodes('layer', 'slice')),
    ...section('Сегменти', nodes('segment')),
    ...section('Файли', nodes('file')),
    ...section("Зв'язки між модулями", diff.edges.modules.map(formatEdge)),
    ...section("Зв'язки між шарами", diff.edges.layers.map(formatEdge)),
  );
  if (diff.nodes.some((node) => node.status === 'moved' && node.kind !== 'file')) {
    lines.push(
      '',
      `Папка вважається перенесеною, коли понад ${percent(MOVE_THRESHOLD)} її файлів перейшли в ту саму нову.`,
    );
  }

  const counts = (kind: Review['otherFiles'][number]['kind']): number =>
    otherFiles.filter((file) => file.kind === kind).length;
  if (diff.descriptions.length > 0) {
    lines.push('', `Змінені описи з README: ${diff.descriptions.length}`);
  }
  if (otherFiles.length > 0) {
    lines.push(
      '',
      `Змінені файли поза графом: тести ${counts('test')}, виключені ${counts('excluded')}, не код ${counts('not-source')}`,
    );
  }

  const withStatus = (status: 'new' | 'existing') =>
    violations.current.filter((item) => item.status === status).map((item) => item.violation);
  const groups = [
    ['Нові порушення', withStatus('new')],
    ['Порушення, що були й раніше', withStatus('existing')],
    ['Виправлені порушення', violations.resolved],
  ] as const;
  lines.push('');
  for (const [title, items] of groups) {
    lines.push(`${title}: ${items.length}`, ...formatByRule(items, rules));
  }
  lines.push(...formatUnused(review.unusedExceptions));
  return lines.join('\n');
}
