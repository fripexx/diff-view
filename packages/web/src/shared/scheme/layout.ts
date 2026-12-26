import type { SchemeColumn, SchemeItem, SchemeLink, SchemeModel } from './types';

/** Sizes of the mockup; the styles repeat them. */
export const CARD = { width: 240, height: 116, short: 62 };
export const FRAME_HEAD = { height: 80, short: 42 };
export const ROW_HEIGHT = 36;
const GAP = { cards: 16, columns: 90, lanes: 40 };

/** The usual shape of the stage, which decides when a long column is worth splitting. */
const SCREEN = { width: 1200, height: 660 };
const MAX_LANES = 3;
/** Extra lanes make links longer, so they have to pay off. */
const WORTH = 1.12;
const SWEEPS = 6;

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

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
}

export interface SchemePlaces {
  /** Items and rows by id. */
  boxes: ReadonlyMap<string, Box>;
  /** Left edges of the columns, in their order, and the room each of them takes. */
  columns: { column: SchemeColumn; x: number; width: number }[];
  width: number;
  height: number;
}

const heightOf = ({ rows }: SchemeItem, descriptions: boolean): number =>
  rows === null
    ? descriptions
      ? CARD.height
      : CARD.short
    : (descriptions ? FRAME_HEAD.height : FRAME_HEAD.short) + rows.length * ROW_HEIGHT;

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

const sumHeights = (items: SchemeItem[]): number =>
  items.reduce((sum, item) => sum + heightOf(item, true) + GAP.cards, -GAP.cards);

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

interface ArrangeOptions {
  /** New links do not change the order, so cards stay in place while a person draws links. */
  isCalm?: boolean;
  /** One long column may take more room when there is little else. */
  maxLanes?: number;
}

/** Decides who stands where. Distances and descriptions do not change it. */
export function arrangeScheme(
  model: SchemeModel,
  { isCalm = false, maxLanes = MAX_LANES }: ArrangeOptions = {},
): ArrangedColumn[] {
  const links = isCalm ? model.links.filter(({ status }) => status !== 'added') : model.links;
  const ordered = orderItems({ ...model, links });
  const variants = ordered.map((items) =>
    Array.from({ length: maxLanes }, (_, index) => {
      const lanes = split(items, index + 1);
      return { lanes, height: Math.max(0, ...lanes.map(sumHeights)) };
    }),
  );
  const pick = (limit: number) =>
    variants.map((options) => options.find(({ height }) => height <= limit) ?? options.at(-1)!);
  const scaleOf = (picked: ReturnType<typeof pick>): number => {
    const width = picked.reduce(
      (sum, { lanes }) =>
        sum + lanes.length * (CARD.width + GAP.lanes) - GAP.lanes + GAP.columns,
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

/** Places everything. The distances move cards apart, their size stays the same. */
export function placeScheme(
  arranged: readonly ArrangedColumn[],
  { cards, columns, descriptions }: SchemeSize,
): SchemePlaces {
  const cardHeight = descriptions ? CARD.height : CARD.short;
  const extra = (cards - 1) * (cardHeight + GAP.cards);
  const gap = GAP.cards + extra;
  const laneGap = GAP.lanes + extra;
  const columnGap = GAP.columns + (columns - 1) * (CARD.width + GAP.columns);

  const laneHeight = (lane: SchemeItem[]): number =>
    lane.reduce((sum, item) => sum + heightOf(item, descriptions) + gap, -gap);
  const height = Math.max(0, ...arranged.flatMap(({ lanes }) => lanes.map(laneHeight)));
  const boxes = new Map<string, Box>();
  const places: SchemePlaces['columns'] = [];
  let x = 0;
  for (const { column, lanes } of arranged) {
    const width = Math.max(1, lanes.length) * (CARD.width + laneGap) - laneGap;
    places.push({ column, x, width });
    for (const [index, lane] of lanes.entries()) {
      const left = x + index * (CARD.width + laneGap);
      let y = (height - laneHeight(lane)) / 2;
      for (const item of lane) {
        const own = heightOf(item, descriptions);
        boxes.set(item.id, { x: left, y, width: CARD.width, height: own });
        const top = y + own - (item.rows?.length ?? 0) * ROW_HEIGHT;
        for (const [at, row] of (item.rows ?? []).entries()) {
          const box = { x: left, y: top + at * ROW_HEIGHT, width: CARD.width, height: ROW_HEIGHT };
          boxes.set(row.id, box);
        }
        y += own + gap;
      }
    }
    x += width + columnGap;
  }
  return { boxes, columns: places, width: Math.max(0, x - columnGap), height };
}

export interface Route {
  line: string;
  /** Triangle at the end. */
  tip: string;
  /** Where a label stands near the end and near the start of the line. */
  labels: { end: Point; start: Point };
}
interface Point {
  x: number;
  y: number;
}

const LABEL_GAP = 45;

/** To the right as usual. A line back, or down its own lane, leaves and enters on the right side. */
export function routeLink(from: Box, to: Box): Route {
  const start = from.y + from.height / 2;
  const end = to.y + to.height / 2;
  const right = from.x + from.width;
  const tipAt = (x: number, direction: 1 | -1): string => `M${x} ${end}l${-9 * direction} -5v10z`;
  if (to.x > from.x) {
    const bend = Math.max(50, (to.x - right) * 0.5);
    const [x0, x1, x2, x3] = [right, right + bend, to.x - bend, to.x - 7];
    const reach = Math.min(LABEL_GAP, (to.x - right) / 2);
    /** Height of the curve at a given place. */
    const at = (x: number): Point => {
      let [low, high] = [0, 1];
      for (let step = 0; step < 14; step += 1) {
        const t = (low + high) / 2;
        const u = 1 - t;
        const now = u ** 3 * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t ** 3 * x3;
        if (now < x) low = t;
        else high = t;
      }
      return { x, y: start + (end - start) * (3 * low * low - 2 * low ** 3) };
    };
    return {
      line: `M${x0} ${start}C${x1} ${start} ${x2} ${end} ${x3} ${end}`,
      tip: tipAt(to.x, 1),
      labels: { end: at(to.x - reach), start: at(right + reach) },
    };
  }
  const x = to.x + to.width;
  if (to.x === from.x) {
    const middle = { x: x + 60, y: (start + end) / 2 };
    return {
      line: `M${x} ${start}C${x + 76} ${start} ${x + 76} ${end} ${x + 7} ${end}`,
      tip: tipAt(x, -1),
      labels: { end: middle, start: middle },
    };
  }
  const bend = Math.max(50, (from.x - x) * 0.5);
  const middle = { x: (from.x + x) / 2, y: (start + end) / 2 };
  return {
    line: `M${from.x} ${start}C${from.x - bend} ${start} ${x + bend} ${end} ${x + 7} ${end}`,
    tip: tipAt(x, -1),
    labels: { end: middle, start: middle },
  };
}

/** Width of a line tells about the number of imports. */
export const widthOf = ({ imports, bad }: SchemeLink): number =>
  Math.min(4, 1.2 + imports * 0.3) + (bad ? 1 : 0);
