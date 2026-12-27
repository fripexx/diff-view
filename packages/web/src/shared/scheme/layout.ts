import { isInRows, isReversed, type Direction } from './direction';
import { GUTTER, type Box } from './route';
import type { SchemeColumn, SchemeItem, SchemeModel, Weights } from './types';
import { weighedHeight } from './weight';

/** Sizes of the mockup; the styles repeat them. */
export const CARD = { width: 240, height: 116, short: 62 };
export const FRAME_HEAD = { height: 80, short: 42 };
export const ROW_HEIGHT = 36;
const GAP = { cards: 16, columns: 90, lanes: 40 };
/** Between layers that are rows, and how much twice the distance adds. */
const ROW_GAP = { layers: 80, step: CARD.height + 80 };

/** The usual shape of the stage, which decides when a long layer is worth splitting. */
const SCREEN = { width: 1200, height: 660 };
const MAX_LANES = 3;
/** Rows of a frame in one column, when layers are rows. The next ones make the frame wider. */
const FOLD = 6;
const MOST_IN_ROW = 14;
/** Extra lanes make links longer, so they have to pay off. */
const WORTH = 1.12;
const SWEEPS = 6;

/** Items of a column stand in one or more lanes. */
export interface ArrangedColumn {
  column: SchemeColumn;
  lanes: SchemeItem[][];
}

export interface SchemeGaps {
  /** 1 is the normal distance. */
  cards: number;
  columns: number;
}

export interface SchemeSize extends SchemeGaps {
  descriptions: boolean;
  /** Heights show lines of code; without it all cards are the same. */
  weights?: Weights | null;
  /** To the right unless told otherwise. */
  direction?: Direction;
}

export interface SchemePlaces {
  /** Items and rows by id. */
  boxes: ReadonlyMap<string, Box>;
  /** The room each layer takes, in their order: a column, or a row across the whole scheme. */
  columns: ({ column: SchemeColumn } & Omit<Box, 'hold'>)[];
  width: number;
  height: number;
}

/** What decides how high things are. */
interface Shape {
  descriptions: boolean;
  weights: Weights | null;
  inRows: boolean;
}

/** Columns of rows inside of a frame. */
const foldsOf = ({ rows }: SchemeItem, inRows: boolean): number =>
  inRows ? Math.max(1, Math.ceil((rows?.length ?? 0) / FOLD)) : 1;

/** Rows of a frame, column by column: where each of them begins, and the longest column. */
function stack({ rows }: SchemeItem, { weights, inRows }: Shape) {
  const places: { fold: number; top: number; height: number }[] = [];
  let [top, longest] = [0, 0];
  for (const [index, { id }] of (rows ?? []).entries()) {
    const fold = inRows ? Math.floor(index / FOLD) : 0;
    if (fold !== places.at(-1)?.fold) top = 0;
    const height = weights ? weighedHeight(weights, id, 'row') : ROW_HEIGHT;
    places.push({ fold, top, height });
    top += height;
    longest = Math.max(longest, top);
  }
  return { places, longest };
}

const headOf = ({ descriptions }: Shape): number =>
  descriptions ? FRAME_HEAD.height : FRAME_HEAD.short;
const cardOf = ({ descriptions }: Pick<Shape, 'descriptions'>): number =>
  descriptions ? CARD.height : CARD.short;

const heightOf = (item: SchemeItem, shape: Shape): number => {
  if (item.rows !== null) return headOf(shape) + stack(item, shape).longest;
  return shape.weights ? weighedHeight(shape.weights, item.id, 'card') : cardOf(shape);
};

/** How long a lane becomes with this item: down a column, or along a row. */
const lengthOf = (item: SchemeItem, shape: Shape): number =>
  shape.inRows ? foldsOf(item, true) * CARD.width : heightOf(item, shape);

const laneLength = (lane: readonly SchemeItem[], gap: number, shape: Shape): number =>
  lane.reduce((sum, item) => sum + lengthOf(item, shape) + gap, -gap);

/** How much a lane takes across: the width of a column, or the height of a row. */
const laneDepth = (lane: readonly SchemeItem[], shape: Shape): number => {
  if (!shape.inRows) return CARD.width;
  const heights = lane.map((item) => heightOf(item, shape));
  return heights.length > 0 ? Math.max(...heights) : cardOf(shape);
};

/** Puts items next to those they are linked to, so that fewer lines cross. */
function orderItems({ columns, links }: SchemeModel): SchemeItem[][] {
  const owner = new Map<string, string>();
  const columnOf = new Map<string, number>();
  for (const [index, { items }] of columns.entries()) {
    for (const { id, rows } of items) {
      owner.set(id, id);
      columnOf.set(id, index);
      for (const row of rows ?? []) owner.set(row.id, id);
    }
  }
  const before = new Map<string, Set<string>>();
  const after = new Map<string, Set<string>>();
  const note = (map: typeof before, id: string, other: string): void =>
    void map.set(id, (map.get(id) ?? new Set()).add(other));
  for (const link of links) {
    const from = owner.get(link.from);
    const to = owner.get(link.to);
    if (!from || !to || columnOf.get(from) === columnOf.get(to)) continue;
    note(after, from, to);
    note(before, to, from);
  }

  const place = new Map<string, number>();
  const settle = (items: SchemeItem[]): void => {
    for (const [index, { id }] of items.entries()) place.set(id, (index + 0.5) / items.length);
  };
  const result = columns.map(({ items }) => [...items]);
  for (const items of result) settle(items);
  for (let sweep = 0; sweep < SWEEPS; sweep += 1) {
    const isBack = sweep % 2 === 1;
    const near = isBack ? after : before;
    for (const items of isBack ? [...result].reverse() : result) {
      const wish = new Map(
        items.map(({ id }) => {
          const others = [...(near.get(id) ?? [])].map((other) => place.get(other) ?? 0.5);
          const sum = others.reduce((total, value) => total + value, 0);
          return [id, others.length > 0 ? sum / others.length : (place.get(id) ?? 0.5)];
        }),
      );
      items.sort((a, b) => (wish.get(a.id) ?? 0) - (wish.get(b.id) ?? 0));
      settle(items);
    }
  }
  return result;
}

/** Splits a column into lanes of about the same height; the order inside a lane stays. */
function split(items: SchemeItem[], count: number, shape: Shape): SchemeItem[][] {
  const lanes = Array.from({ length: Math.min(count, items.length) }, () => new Set<SchemeItem>());
  const heights = lanes.map(() => 0);
  const byHeight = [...items].sort((a, b) => heightOf(b, shape) - heightOf(a, shape));
  for (const item of byHeight) {
    const lowest = heights.indexOf(Math.min(...heights));
    lanes[lowest]?.add(item);
    heights[lowest] = (heights[lowest] ?? 0) + heightOf(item, shape) + GAP.cards;
  }
  return lanes.map((lane) => items.filter((item) => lane.has(item)));
}

/** Fills lanes one after another, each up to the width of so many cards. */
function wrap(items: SchemeItem[], perRow: number, shape: Shape): SchemeItem[][] {
  const most = perRow * (CARD.width + GAP.cards) - GAP.cards;
  const lanes: SchemeItem[][] = [];
  for (const item of items) {
    const last = lanes.at(-1);
    if (last && laneLength([...last, item], GAP.cards, shape) <= most) last.push(item);
    else lanes.push([item]);
  }
  return lanes;
}

/** How many cards stand in one row, the same for all layers, so that the scheme looks biggest. */
export function pickPerRow(
  { columns }: SchemeModel,
  room: { width: number; height: number },
  weights: Weights | null = null,
): number {
  const shape = { descriptions: true, weights, inRows: true };
  let best = { perRow: 1, scale: 0 };
  for (let perRow = 2; perRow <= MOST_IN_ROW; perRow += 1) {
    const layers = columns.map(({ items }) => wrap(items, perRow, shape));
    const width = Math.max(
      CARD.width,
      ...layers.flat().map((lane) => laneLength(lane, GAP.cards, shape)),
    );
    const height = layers.reduce(
      (sum, lanes) =>
        lanes.reduce((all, lane) => all + laneDepth(lane, shape) + GAP.cards, sum) -
        GAP.cards +
        ROW_GAP.layers,
      -ROW_GAP.layers,
    );
    const scale = Math.min(1, room.width / width, room.height / height);
    if (scale > best.scale + 0.004) best = { perRow, scale };
  }
  return best.perRow;
}

interface ArrangeOptions {
  /** New links do not change the order, so cards stay in place while a person draws links. */
  isCalm?: boolean;
  /** One long column may take more room when there is little else. */
  maxLanes?: number;
  /** Layers are rows, and each of them takes so many cards before it goes on in the next lane. */
  perRow?: number | null;
  weights?: Weights | null;
}

/** Decides who stands where. Distances and descriptions do not change it. */
export function arrangeScheme(
  model: SchemeModel,
  { isCalm = false, maxLanes = MAX_LANES, perRow = null, weights = null }: ArrangeOptions = {},
): ArrangedColumn[] {
  const shape = { descriptions: true, weights, inRows: perRow !== null };
  const links = isCalm ? model.links.filter(({ status }) => status !== 'added') : model.links;
  const ordered = orderItems({ ...model, links });
  if (perRow !== null) {
    return model.columns.map((column, at) => ({
      column,
      lanes: wrap(ordered[at] ?? [], perRow, shape),
    }));
  }
  const variants = ordered.map((items) =>
    Array.from({ length: maxLanes }, (_, index) => {
      const lanes = split(items, index + 1, shape);
      const lengths = lanes.map((lane) => laneLength(lane, GAP.cards, shape));
      return { lanes, height: Math.max(0, ...lengths) };
    }),
  );
  const pick = (limit: number) =>
    variants.map((options) => options.find(({ height }) => height <= limit) ?? options.at(-1)!);
  const scaleOf = (picked: ReturnType<typeof pick>): number => {
    const width = picked.reduce(
      (sum, { lanes }) => sum + lanes.length * (CARD.width + GAP.lanes) - GAP.lanes + GAP.columns,
      -GAP.columns,
    );
    const height = Math.max(...picked.map((option) => option.height));
    return Math.min(1, SCREEN.width / width, SCREEN.height / height);
  };
  let best = pick(Infinity);
  let bestScale = scaleOf(best);
  const limits = [...new Set(variants.flat().map(({ height }) => height))].sort((a, b) => b - a);
  for (const limit of limits) {
    const next = pick(limit);
    const scale = scaleOf(next);
    if (scale <= bestScale * WORTH) continue;
    best = next;
    bestScale = scale;
  }
  return model.columns.map((column, index) => ({ column, lanes: best[index]?.lanes ?? [] }));
}

/** Rows of a frame. When layers are rows, they leave a way for lines on their left. */
function placeRows(item: SchemeItem, frame: Box, shape: Shape): [id: string, box: Box][] {
  const { places } = stack(item, shape);
  return (item.rows ?? []).map((row, index) => {
    const { fold, top, height } = places[index]!;
    const y = frame.y + headOf(shape) + top;
    const box: Box = { x: frame.x, y, width: CARD.width, height };
    if (!shape.inRows) return [row.id, box];
    const x = frame.x + fold * CARD.width + GUTTER;
    return [row.id, { ...box, x, width: CARD.width - GUTTER, hold: { frame } }];
  });
}

/** Places everything. The distances move cards apart, their size stays the same. */
export function placeScheme(
  arranged: readonly ArrangedColumn[],
  { cards, columns, descriptions, weights = null, direction = 'right' }: SchemeSize,
): SchemePlaces {
  const inRows = isInRows(direction);
  const shape = { descriptions, weights, inRows };
  const cardHeight = cardOf(shape);
  // Twice the distance means twice the step from a card to the next one.
  const step = (inRows ? CARD.width : cardHeight) + GAP.cards;
  const gap = GAP.cards + (cards - 1) * step;
  const laneGap = (inRows ? GAP.cards : GAP.lanes) + (cards - 1) * (cardHeight + GAP.cards);
  const columnGap = inRows
    ? ROW_GAP.layers + (columns - 1) * ROW_GAP.step
    : GAP.columns + (columns - 1) * (CARD.width + GAP.columns);

  // Everything is placed as if links went to the right or down, and then turned over if needed.
  const depths = arranged.map(({ lanes }) =>
    (lanes.length > 0 ? lanes : [[]]).map((lane) => laneDepth(lane, shape)),
  );
  const layers = depths.map((own) => own.reduce((sum, depth) => sum + depth + laneGap, -laneGap));
  const depth = Math.max(0, layers.reduce((sum, own) => sum + own + columnGap, -columnGap));
  const lengthOfLane = (lane: SchemeItem[]): number => laneLength(lane, gap, shape);
  const length = Math.max(0, ...arranged.flatMap(({ lanes }) => lanes.map(lengthOfLane)));
  const put = (along: number, across: number, size: { along: number; across: number }): Box => {
    const x = isReversed(direction) ? depth - along - size.along : along;
    return inRows
      ? { x: across, y: x, width: size.across, height: size.along }
      : { x, y: across, width: size.along, height: size.across };
  };

  const boxes = new Map<string, Box>();
  const places: SchemePlaces['columns'] = [];
  let start = 0;
  for (const [at, { column, lanes }] of arranged.entries()) {
    const own = layers[at] ?? 0;
    places.push({ column, ...put(start, 0, { along: own, across: length }) });
    let along = start;
    for (const [index, lane] of lanes.entries()) {
      let across = (length - lengthOfLane(lane)) / 2;
      for (const item of lane) {
        const [high, long] = [heightOf(item, shape), lengthOf(item, shape)];
        const box = put(along, across, { along: inRows ? high : CARD.width, across: long });
        boxes.set(item.id, box);
        for (const [id, row] of placeRows(item, box, shape)) boxes.set(id, row);
        across += long + gap;
      }
      along += (depths[at]?.[index] ?? 0) + laneGap;
    }
    start += own + columnGap;
  }
  return {
    ...{ boxes, columns: places },
    ...(inRows ? { width: length, height: depth } : { width: depth, height: length }),
  };
}
