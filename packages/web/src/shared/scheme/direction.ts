/** Where allowed links go: from the layer that uses others to the one that is used. */
export type Direction = 'right' | 'left' | 'down' | 'up';

export const DIRECTIONS: readonly Direction[] = ['right', 'left', 'down', 'up'];

/** Layers are rows, one under another, and not columns. */
export const isInRows = (direction: Direction): boolean =>
  direction === 'down' || direction === 'up';

/** The layer that uses others is at the far edge. */
export const isReversed = (direction: Direction): boolean =>
  direction === 'left' || direction === 'up';

export interface Point {
  x: number;
  y: number;
}

export interface Area extends Point {
  width: number;
  height: number;
}

/** Turns an area as if the links went to the right, so everything else thinks of one direction. */
export function straighten(area: Area, direction: Direction): Area {
  const { x, y, width, height } = area;
  if (direction === 'right') return { x, y, width, height };
  if (direction === 'left') return { x: -x - width, y, width, height };
  const flat = { y: x, width: height, height: width };
  return direction === 'down' ? { x: y, ...flat } : { x: -y - height, ...flat };
}

/** Turns a point back to where it is on the screen. */
export function turn({ x, y }: Point, direction: Direction): Point {
  if (direction === 'right') return { x, y };
  if (direction === 'left') return { x: -x, y };
  return { x: y, y: direction === 'down' ? x : -x };
}
