import { isInRows, isReversed, type Direction } from './direction';
import { GUTTER, type Box } from './route';
import type { SchemeColumn, SchemeItem, SchemeModel } from './types';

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

/** Columns of rows inside of a frame. */
const foldsOf = ({ rows }: SchemeItem, inRows: boolean): number =>
  inRows ? Math.max(1, Math.ceil((rows?.length ?? 0) / FOLD)) : 1;

const heightOf = (item: SchemeItem, descriptions: boolean, inRows = false): number => {
  if (item.rows === null) return descriptions ? CARD.height : CARD.short;
  const lines = inRows ? Math.min(FOLD, item.rows.length) : item.rows.length;
  return (descriptions ? FRAME_HEAD.height : FRAME_HEAD.short) + lines * ROW_HEIGHT;
};

/** How long a lane becomes with this item: down a column, or along a row. */
const lengthOf = (item: SchemeItem, descriptions: boolean, inRows: boolean): number =>
  inRows ? foldsOf(item, inRows) * CARD.width : heightOf(item, descriptions);

const laneLength = (
  lane: readonly SchemeItem[],
  gap: number,
  descriptions: boolean,
  inRows: boolean,
): number => lane.reduce((sum, item) => sum + lengthOf(item, descriptions, inRows) + gap, -gap);

/** How much a lane takes across: the width of a column, or the height of a row. */
const laneDepth = (lane: readonly SchemeItem[], descriptions: boolean, inRows: boolean): number =>
  inRows
    ? Math.max(
        descriptions ? CARD.height : CARD.short,
        ...lane.map((item) => heightOf(item, descriptions, inRows)),
      )
    : CARD.width;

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
function split(items: SchemeItem[], count: number): SchemeItem[][] {
  const lanes = Array.from({ length: Math.min(count, items.length) }, () => new Set<SchemeItem>());
  const heights = lanes.map(() => 0);
  const byHeight = [...items].sort((a, b) => heightOf(b, true) - heightOf(a, true));
  for (const item of byHeight) {
    const lowest = heights.indexOf(Math.min(...heights));
    lanes[lowest]?.add(item);
    heights[lowest] = (heights[lowest] ?? 0) + heightOf(item, true) + GAP.cards;
  }
  return lanes.map((lane) => items.filter((item) => lane.has(item)));
}

/** Fills lanes one after another, each up to the width of so many cards. */
function wrap(items: SchemeItem[], perRow: number): SchemeItem[][] {
  const most = perRow * (CARD.width + GAP.cards) - GAP.cards;
  const lanes: SchemeItem[][] = [];
  for (const item of items) {
    const last = lanes.at(-1);
    if (last && laneLength([...last, item], GAP.cards, true, true) <= most) last.push(item);
    else lanes.push([item]);
  }
  return lanes;
}

/** How many cards stand in one row, the same for all layers, so that the scheme looks biggest. */
export function pickPerRow(
  { columns }: SchemeModel,
  room: { width: number; height: number },
): number {
  let best = { perRow: 1, scale: 0 };
  for (let perRow = 2; perRow <= MOST_IN_ROW; perRow += 1) {
    const layers = columns.map(({ items }) => wrap(items, perRow));
    const width = Math.max(
      CARD.width,
      ...layers.flat().map((lane) => laneLength(lane, GAP.cards, true, true)),
    );
    const height = layers.reduce(
      (sum, lanes) =>
        lanes.reduce((all, lane) => all + laneDepth(lane, true, true) + GAP.cards, sum) -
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
}

/** Decides who stands where. Distances and descriptions do not change it. */
export function arrangeScheme(
  model: SchemeModel,
  { isCalm = false, maxLanes = MAX_LANES, perRow = null }: ArrangeOptions = {},
): ArrangedColumn[] {
  const links = isCalm ? model.links.filter(({ status }) => status !== 'added') : model.links;
  const ordered = orderItems({ ...model, links });
  if (perRow !== null) {
    return model.columns.map((column, at) => ({ column, lanes: wrap(ordered[at] ?? [], perRow) }));
  }
  const variants = ordered.map((items) =>
    Array.from({ length: maxLanes }, (_, index) => {
      const lanes = split(items, index + 1);
      const lengths = lanes.map((lane) => laneLength(lane, GAP.cards, true, false));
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
function placeRows(item: SchemeItem, frame: Box, inRows: boolean): [id: string, box: Box][] {
  const rows = item.rows ?? [];
  const lines = inRows ? Math.min(FOLD, rows.length) : rows.length;
  const top = frame.y + frame.height - lines * ROW_HEIGHT;
  return rows.map((row, index) => {
    const fold = inRows ? Math.floor(index / FOLD) : 0;
    const y = top + (index - fold * FOLD) * ROW_HEIGHT;
    const box: Box = { x: frame.x, y, width: CARD.width, height: ROW_HEIGHT };
    if (!inRows) return [row.id, box];
    const x = frame.x + fold * CARD.width + GUTTER;
    return [row.id, { ...box, x, width: CARD.width - GUTTER, hold: { frame } }];
  });
}

/** Places everything. The distances move cards apart, their size stays the same. */
export function placeScheme(
  arranged: readonly ArrangedColumn[],
  { cards, columns, descriptions, direction = 'right' }: SchemeSize,
): SchemePlaces {
  const inRows = isInRows(direction);
  const cardHeight = descriptions ? CARD.height : CARD.short;
  // Twice the distance means twice the step from a card to the next one.
  const step = (inRows ? CARD.width : cardHeight) + GAP.cards;
  const gap = GAP.cards + (cards - 1) * step;
  const laneGap = (inRows ? GAP.cards : GAP.lanes) + (cards - 1) * (cardHeight + GAP.cards);
  const columnGap = inRows
    ? ROW_GAP.layers + (columns - 1) * ROW_GAP.step
    : GAP.columns + (columns - 1) * (CARD.width + GAP.columns);

  // Everything is placed as if links went to the right or down, and then turned over if needed.
  const depths = arranged.map(({ lanes }) =>
    (lanes.length > 0 ? lanes : [[]]).map((lane) => laneDepth(lane, descriptions, inRows)),
  );
  const layers = depths.map((own) => own.reduce((sum, depth) => sum + depth + laneGap, -laneGap));
  const depth = Math.max(0, layers.reduce((sum, own) => sum + own + columnGap, -columnGap));
  const lengthOfLane = (lane: SchemeItem[]): number => laneLength(lane, gap, descriptions, inRows);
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
        const [high, long] = [
          heightOf(item, descriptions, inRows),
          lengthOf(item, descriptions, inRows),
        ];
        const box = put(along, across, { along: inRows ? high : CARD.width, across: long });
        boxes.set(item.id, box);
        for (const [id, row] of placeRows(item, box, inRows)) boxes.set(id, row);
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
