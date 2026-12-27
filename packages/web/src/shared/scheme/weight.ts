import type { SchemeModel, SchemeWeight, Weights } from './types';

/**
 * The only place that turns lines of code into heights. The biggest modules have tens of times
 * more code than the smallest, so heights follow the square root: both ends can be told apart.
 */
const SIZES = {
  card: { least: 62, most: 320 },
  /** An element of a frame is half as high as a card would be, without an upper limit. */
  row: { least: 36, share: 0.5 },
  /** A card without lines to compare: a neighbour, or a plan without code. */
  unweighed: 78,
  /** Pixels for a root of a line, unless the heaviest card would become too high. */
  step: 7,
};

export function weighedHeight({ lines, step }: Weights, id: string, kind: 'card' | 'row'): number {
  const { card, row, unweighed } = SIZES;
  const own = lines.get(id);
  if (own === undefined) return kind === 'card' ? unweighed : row.least;
  const height = step * Math.sqrt(own);
  if (kind === 'row') return Math.max(row.least, Math.round(height * row.share));
  return Math.min(card.most, Math.max(card.least, Math.round(height)));
}

/** Lines in the end of the branch. What is gone keeps the size it had. */
const linesOf = ({ before, after }: SchemeWeight): number => after || before;

/** Lines of everything here, and the scale at which the heaviest card still fits. */
export function weigh({ columns }: SchemeModel): Weights {
  const lines = new Map<string, number>();
  let heaviest = 1;
  for (const item of columns.flatMap((column) => column.items)) {
    for (const { id, weight, ghost } of [item, ...(item.rows ?? [])]) {
      const own = weight && (ghost ? weight.before : linesOf(weight));
      if (!own) continue;
      lines.set(id, own);
      if (id === item.id && item.rows === null) heaviest = Math.max(heaviest, own);
    }
  }
  return { lines, step: Math.min(SIZES.step, SIZES.card.most / Math.sqrt(heaviest)) };
}
