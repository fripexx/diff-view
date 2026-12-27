import { isInRows, straighten, turn, type Area, type Direction, type Point } from './direction';
import type { SchemeLink } from './types';

export interface Box extends Point {
  width: number;
  height: number;
  /** A row of a frame, when layers stand one under another: lines come to it from the left. */
  hold?: { frame: Omit<Box, 'hold'> };
}

export interface Route {
  line: string;
  /** Triangle at the end. */
  tip: string;
  /** The part inside of a frame, which has to be drawn above it. */
  inside?: { line: string; tip: string };
  /** Where a label stands near the end and near the start of the line. */
  labels: { end: Point; start: Point };
}

/** Width of the way along the rows of a frame. */
export const GUTTER = 16;
const LABEL_GAP = 45;
const TIP = 7;
const MIN_BEND = 50;
const CORNER = 6;
/** In rows labels stand in the middle of the usual gap between layers. */
const LABEL_GAP_ROWS = 40;
/** Closer than this there is no room for a line between two cards. */
const NEAR = 30;
const AROUND = 76;

type Curve = [Point, Point, Point, Point];

const onCurve = ([a, b, c, d]: Curve, t: number): Point => {
  const u = 1 - t;
  const mix = (key: 'x' | 'y'): number =>
    u ** 3 * a[key] + 3 * u * u * t * b[key] + 3 * u * t * t * c[key] + t ** 3 * d[key];
  return { x: mix('x'), y: mix('y') };
};

/** Point of a curve at a given distance, when the curve never goes back. */
function atPlace(curve: Curve, x: number): Point {
  const isBack = curve[3].x < curve[0].x;
  let [low, high] = [0, 1];
  for (let step = 0; step < 14; step += 1) {
    const t = (low + high) / 2;
    if (onCurve(curve, t).x < x !== isBack) low = t;
    else high = t;
  }
  return { x, y: onCurve(curve, low).y };
}

/** Writes paths for the direction of the scheme; all sums above it are made for lines to the right. */
function pen(direction: Direction) {
  const at = (x: number, y: number): string => {
    const point = turn({ x, y }, direction);
    return `${point.x} ${point.y}`;
  };
  return {
    at,
    curve: ([a, b, c, d]: Curve): string =>
      `M${at(a.x, a.y)}C${at(b.x, b.y)} ${at(c.x, c.y)} ${at(d.x, d.y)}`,
    /** The line comes to the point from the side where `from` points. */
    tip: ({ x, y }: Point, from: Point): string => {
      const back = turn(from, direction);
      const wing = back.y === 0 ? `l${9 * back.x} -5v10z` : `l-5 ${9 * back.y}h10z`;
      return `M${at(x, y)}${wing}`;
    },
    labels: (end: Point, start: Point): Route['labels'] => ({
      end: turn(end, direction),
      start: turn(start, direction),
    }),
  };
}

const middleOf = ({ y, height }: Area): number => y + height / 2;

/** Forward as usual. A line back, or along its own lane, leaves and enters on the far side. */
export function routeLink(fromBox: Box, toBox: Box, direction: Direction = 'right'): Route {
  if (isInRows(direction)) return routeInRows(fromBox, toBox, direction);
  const { curve, tip, labels } = pen(direction);
  const from = straighten(fromBox, direction);
  const to = straighten(toBox, direction);
  const [start, end] = [middleOf(from), middleOf(to)];
  const right = from.x + from.width;
  if (to.x > from.x) {
    const bend = Math.max(MIN_BEND, (to.x - right) * 0.5);
    const line: Curve = [
      { x: right, y: start },
      { x: right + bend, y: start },
      { x: to.x - bend, y: end },
      { x: to.x - TIP, y: end },
    ];
    const reach = Math.min(LABEL_GAP, (to.x - right) / 2);
    return {
      line: curve(line),
      tip: tip({ x: to.x, y: end }, { x: -1, y: 0 }),
      labels: labels(atPlace(line, to.x - reach), atPlace(line, right + reach)),
    };
  }
  const x = to.x + to.width;
  const isBeside = to.x === from.x;
  const far = x + AROUND;
  const bend = Math.max(MIN_BEND, (from.x - x) * 0.5);
  const middle = { x: isBeside ? far - 16 : (from.x + x) / 2, y: (start + end) / 2 };
  return {
    line: curve([
      { x: isBeside ? x : from.x, y: start },
      { x: isBeside ? far : from.x - bend, y: start },
      { x: isBeside ? far : x + bend, y: end },
      { x: x + TIP, y: end },
    ]),
    tip: tip({ x, y: end }, { x: 1, y: 0 }),
    labels: labels(middle, middle),
  };
}

interface End {
  /** Where the curve begins, and where it goes from there. */
  gate: Point;
  out: 1 | -1;
}

/** Rows of a frame are reached by a narrow way along their left side, so no name is covered. */
const wayOf = (row: Box): number => row.x - GUTTER / 2;

/** The part of a line inside of a frame, from its edge to a row or back. */
function tailOf(
  row: Box,
  frame: Omit<Box, 'hold'>,
  out: 1 | -1,
  isIn: boolean,
  direction: Direction,
): { line: string; tip: string } {
  const isBelow = (direction === 'down') === out > 0;
  const [x, y] = [wayOf(row), middleOf(row)];
  const edge = isBelow ? frame.y + frame.height : frame.y;
  const turnAt = y + (isBelow ? CORNER : -CORNER);
  return isIn
    ? {
        line: `M${x} ${edge}L${x} ${turnAt}Q${x} ${y} ${x + 4} ${y}`,
        tip: `M${row.x + 2} ${y}l-9 -5v10z`,
      }
    : { line: `M${row.x} ${y}L${x + 4} ${y}Q${x} ${y} ${x} ${turnAt}L${x} ${edge}`, tip: '' };
}

/** Everything about a line when layers are rows. Sums are made as if it went to the right. */
function routeInRows(fromBox: Box, toBox: Box, direction: Direction): Route {
  const { curve, tip, labels } = pen(direction);
  const areaOf = (box: Box): Area => straighten(box.hold?.frame ?? box, direction);
  const [from, to] = [areaOf(fromBox), areaOf(toBox)];
  const isForward = to.x - from.x - from.width > NEAR;
  const isBack = from.x - to.x - to.width > NEAR;
  const endOf = (box: Box, area: Area, out: 1 | -1): End => ({
    gate: {
      x: out > 0 ? area.x + area.width : area.x,
      y: box.hold ? wayOf(box) : middleOf(area),
    },
    out,
  });
  const a = endOf(fromBox, from, isBack ? -1 : 1);
  const b = endOf(toBox, to, isForward ? -1 : 1);
  const span = Math.abs(b.gate.x - a.gate.x);
  const bend = Math.max(MIN_BEND, span * 0.5);
  /** Next to each other: the line goes around, past both of them. */
  const far = Math.max(a.gate.x, b.gate.x) + AROUND;
  const isAround = !isForward && !isBack;
  const line: Curve = [
    a.gate,
    { x: isAround ? far : a.gate.x + a.out * bend, y: a.gate.y },
    { x: isAround ? far : b.gate.x + b.out * bend, y: b.gate.y },
    { x: b.gate.x + (toBox.hold ? 0 : b.out * TIP), y: b.gate.y },
  ];
  const reach = Math.min(LABEL_GAP_ROWS, span / 2);
  const middle = {
    x: isAround ? far - 16 : (a.gate.x + b.gate.x) / 2,
    y: (a.gate.y + b.gate.y) / 2,
  };
  const tails = [
    ...(fromBox.hold ? [tailOf(fromBox, fromBox.hold.frame, a.out, false, direction)] : []),
    ...(toBox.hold ? [tailOf(toBox, toBox.hold.frame, b.out, true, direction)] : []),
  ];
  return {
    line: curve(line),
    tip: toBox.hold ? '' : tip(b.gate, { x: b.out, y: 0 }),
    ...(tails.length > 0 && {
      inside: {
        line: tails.map((one) => one.line).join(''),
        tip: tails.map((one) => one.tip).join(''),
      },
    }),
    labels: isForward
      ? labels(atPlace(line, b.gate.x - reach), atPlace(line, a.gate.x + reach))
      : labels(middle, middle),
  };
}

/** The end of a line that leads to a pointer and not to a card yet. */
export function routeToPoint(from: Point, to: Point, direction: Direction): string {
  const flat = (point: Point) => straighten({ ...point, width: 0, height: 0 }, direction);
  const [a, b] = [flat(from), flat(to)];
  const bend = Math.max(MIN_BEND, Math.abs(b.x - a.x) * 0.5);
  return pen(direction).curve([a, { x: a.x + bend, y: a.y }, { x: b.x - bend, y: b.y }, b]);
}

const STUB = 34;
const SHORT_STUB = 12;

export interface Cut {
  line: string;
  bar: string;
  /** Null where there is no room for a word. */
  label: Point | null;
}

/** A broken line with a bar, where links would come from. */
export function routeCut(box: Box, direction: Direction, isTight = false): Cut {
  if (isInRows(direction) && box.hold) {
    const y = middleOf(box);
    const end = box.x - SHORT_STUB;
    return { line: `M${box.x} ${y}h${-SHORT_STUB}`, bar: `M${end} ${y - 9}v18`, label: null };
  }
  const at = straighten(box, direction);
  const length = isTight ? SHORT_STUB : STUB;
  const [from, end] = [at.x, at.x - length].map((x) => turn({ x, y: middleOf(at) }, direction));
  const { x, y } = end!;
  const isFlat = !isInRows(direction);
  return {
    line: `M${from!.x} ${from!.y}${isFlat ? `h${x - from!.x}` : `v${y - from!.y}`}`,
    bar: isFlat ? `M${x} ${y - 9}v18` : `M${x - 9} ${y}h18`,
    label: isTight ? null : isFlat ? { x, y: y - 14 } : { x: x + 34, y: y + 4 },
  };
}

/** Width of a line tells about the number of imports. */
export const widthOf = ({ imports, bad }: SchemeLink): number =>
  Math.min(4, 1.2 + imports * 0.3) + (bad ? 1 : 0);
