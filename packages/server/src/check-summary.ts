import type { CheckResult, Rule, RuleException, Violation } from '@archview/core';
import { inImports, pathOf, plural } from './text.js';

const SEVERITIES = { error: 'помилка', warn: 'попередження' } as const;

export function formatViolation(violation: Violation): string {
  const reason = violation.exception === undefined ? '' : ` [виняток: ${violation.exception}]`;
  if (violation.type === 'import') {
    const types = violation.typeOnly ? ', лише типи' : '';
    const count = inImports(violation.imports);
    return `${pathOf(violation.from)} → ${pathOf(violation.to)} (${count}${types})${reason}`;
  }
  const { path, members } = violation;
  const loop = [...path, ...path.slice(0, 1)].map(pathOf).join(' → ');
  const size = members.length > path.length ? ` (усього в циклі: ${members.length})` : '';
  return `${loop}${size}${reason}`;
}

/** Violations under the titles of their rules. */
export function formatByRule(violations: Violation[], rules: readonly Rule[]): string[] {
  const lines: string[] = [];
  for (const { id, title } of rules) {
    const own = violations.filter((violation) => violation.rule === id);
    const [first] = own;
    if (!first) continue;
    lines.push(`  ${title} (${id}, ${SEVERITIES[first.severity]}): ${own.length}`);
    lines.push(...own.map((violation) => `    ${formatViolation(violation)}`));
  }
  return lines;
}

export const formatUnused = (exceptions: readonly RuleException[]): string[] =>
  exceptions.map(
    ({ rule, from, to }) =>
      `Виняток нічого не покриває, його можна видалити: ${rule}, ${[from, to].filter(Boolean).join(' → ')}`,
  );

/** Violations that are not accepted by an exception. */
export const countActive = (violations: Violation[], severity: Violation['severity']): number =>
  violations.filter((item) => item.severity === severity && item.exception === undefined).length;

export function formatCheck(
  { violations, unusedExceptions }: CheckResult,
  rules: readonly Rule[],
): string {
  const accepted = violations.filter((violation) => violation.exception !== undefined).length;
  const totals = [
    plural(countActive(violations, 'error'), 'помилка', 'помилки', 'помилок'),
    plural(countActive(violations, 'warn'), 'попередження', 'попередження', 'попереджень'),
    ...(accepted > 0 ? [plural(accepted, 'виняток', 'винятки', 'винятків')] : []),
  ];
  return [
    `Правила архітектури: ${totals.join(', ')}`,
    ...formatByRule(violations, rules),
    ...formatUnused(unusedExceptions),
  ].join('\n');
}
