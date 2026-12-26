import { explainViolation } from '@archview/core';
import type { ReviewData } from '@archview/server';

export interface Problem {
  id: string;
  rule: string;
  title: string;
  /** What is wrong and what to do about it. */
  why: string;
  severity: 'error' | 'warn';
  isNew: boolean;
  /** Reason from the config, when it accepts this problem. */
  exception: string | null;
  isCycle: boolean;
  /** Ids of both ends of an import, or of the members of a cycle in order. */
  path: string[];
  /** The same as modules, without repeats. */
  modules: string[];
  /** Every link that takes part, as pairs of ids. */
  links: [from: string, to: string][];
}

/** Problems of head, new ones first. `moduleOf` lifts files to modules. */
export function describeProblems(
  { review, rules }: Pick<ReviewData, 'review' | 'rules'>,
  moduleOf: (id: string) => string | null,
): Problem[] {
  const titles = new Map(rules.map((rule) => [rule.id, rule.title]));
  return review.violations.current
    .map(({ status, violation }, index): Problem => {
      const title = titles.get(violation.rule) ?? violation.rule;
      const isCycle = violation.type === 'cycle';
      const path = violation.type === 'cycle' ? violation.path : [violation.from, violation.to];
      const links = path.flatMap((from, at): [string, string][] => {
        const to = path[at + 1] ?? (isCycle ? path[0] : undefined);
        return to === undefined ? [] : [[from, to]];
      });
      return {
        ...{ title, isCycle, path, links },
        id: `${violation.rule} ${index}`,
        rule: violation.rule,
        why: explainViolation(violation, title),
        severity: violation.severity,
        isNew: status === 'new',
        exception: violation.exception ?? null,
        modules: [...new Set(path.map((id) => moduleOf(id) ?? id))],
      };
    })
    .sort((a, b) => Number(b.isNew) - Number(a.isNew));
}
