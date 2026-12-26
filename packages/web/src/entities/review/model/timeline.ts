import type { Steps } from '@archview/server';
import { clamp, ease, mix, type Timeline } from '@/shared/scene';
import type { Level } from './levels';
import type { Project } from './project';

type Step = Steps[number];

/** The commit that a moment belongs to, and how much of it has happened: 1 is right after it. */
export function stepAt(time: number, count: number): { index: number; share: number } {
  const at = clamp(time) * count;
  const index = Math.max(0, Math.ceil(at) - 1);
  return { index, share: at - index };
}

/**
 * Plays the commits of a branch. Sizes at every commit are measured; only the way from one
 * commit to the next is drawn in between.
 */
export function commitTimeline(
  project: Project,
  level: Pick<Level, 'sources' | 'ghosts'>,
  steps: Steps,
): Timeline {
  // Links of a collapsed layer are listed by its segments.
  const placeOf = (id: string): string =>
    project.elements.has(id) ? id : (project.moduleOf(id) ?? id);
  const links = steps.map((step) => {
    const result = new Map<string, string>();
    for (const [id, status] of Object.entries(step.links)) {
      const [from = '', to = ''] = id.split('\n');
      // Links of files stay as they are, also those to elements.
      const isFile = from.startsWith('file:');
      result.set(
        isFile ? id : `${placeOf(from)}\n${placeOf(to)}`,
        status,
      );
    }
    return result;
  });

  const between = (time: number, value: (step: Step | null, index: number) => number): number => {
    const { index, share } = stepAt(time, steps.length);
    const before = value(steps[index - 1] ?? null, index - 1);
    return mix(before, value(steps[index] ?? null, index), ease(share));
  };
  const has = (id: string, time: number): number =>
    between(time, (step) => (step && step.nodes[id] ? 1 : 0));

  const partsOf = new Map(
    [...project.modules.values()].map((module) => [`rest:${module.id}`, module]),
  );
  /** Lines of a part at a commit. What a commit does not list is still as in base. */
  const linesAt = (id: string, before: number, step: Step | null): number => {
    const module = partsOf.get(id);
    if (!module) return step?.nodes[id]?.loc ?? before;
    const total = step?.nodes[module.id]?.loc ?? module.before;
    return module.parts
      .filter((part) => part.id !== id)
      .reduce((rest, part) => rest - (step?.nodes[part.id]?.loc ?? part.before), total);
  };

  return {
    block: ({ id, status }, time) =>
      status === null ? 1 : has(level.ghosts.get(id) ?? id, time),
    slab: ({ id, before, status }, block, time) => {
      const module = partsOf.get(id);
      return {
        lines: Math.max(0, between(time, (step) => linesAt(id, before, step))),
        change: status === null ? 1 : has(module ? block.id : id, time),
      };
    },
    link: ({ id, status, move, to }, time) => {
      if (move) return has(to, time);
      if (status === null) return 1;
      const sources = level.sources.get(id) ?? [id];
      return between(time, (_, index) =>
        sources.some((source) => links[index]?.get(source) === status) ? 1 : 0,
      );
    },
  };
}
