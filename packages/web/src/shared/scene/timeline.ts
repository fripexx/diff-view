import { clamp, ease, mix } from './layout';
import type { Status, Timeline } from './types';

/** Without commits: old things go first, then changes, then new things. */
const STARTS: Record<Status, number> = { removed: 0, changed: 0.25, added: 0.5, moved: 0.5 };

const progress = (status: Status | null, time: number): number =>
  status === null ? 1 : ease(clamp((time - STARTS[status]) / 0.5));

export const linearTimeline: Timeline = {
  block: (block, time) => progress(block.ghost ? 'moved' : block.status, time),
  slab: (slab, block, time) => {
    const change = progress(block.status, time);
    return { lines: mix(slab.before, slab.after, change), change };
  },
  link: (link, time) =>
    link.move ? progress('moved', time) : link.status === null ? 1 : ease(time),
};
