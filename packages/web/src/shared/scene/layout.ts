import { Vector3 } from 'three';
import type { SceneBlock, SceneFloor, SceneModel } from './types';

export const BLOCK_WIDTH = 1.55;
const SLAB_GAP = 0.05;
const MIN_SLAB = 0.16;
const GROUND = 0.15;
/** The tallest block; bigger numbers of lines make the whole scale smaller instead. */
const MAX_HEIGHT = 6.5;
const MIN_FLOOR_GAP = 4.25;
/** Distance between blocks in a row of the 2D view. */
const ROW_STEP = 3.3;

export const ease = (x: number): number => x * x * (3 - 2 * x);
export const mix = (a: number, b: number, k: number): number => a + (b - a) * k;
export const clamp = (value: number, min = 0, max = 1): number =>
  Math.min(max, Math.max(min, value));

const largest = (block: SceneBlock): number =>
  block.slabs.reduce((sum, slab) => sum + Math.max(slab.before, slab.after), 0);

/** Lines of code per unit of height. One scale for the whole level, so heights compare. */
export const scaleOf = ({ blocks, linesPerUnit }: SceneModel): number =>
  Math.max(linesPerUnit, ...blocks.map((block) => largest(block) / MAX_HEIGHT));

export const slabHeight = (lines: number, scale: number): number =>
  Math.max(MIN_SLAB, lines / scale);

export const blockHeight = (block: SceneBlock, scale: number): number =>
  block.slabs.reduce(
    (sum, slab) => sum + slabHeight(Math.max(slab.before, slab.after), scale) + SLAB_GAP,
    0,
  );

export interface FloorPlace {
  floor: SceneFloor;
  y: number;
  radius: number;
  isLowest: boolean;
}

export interface BlockPlace {
  position: Vector3;
  /** From the trunk to the block, along the ground. */
  direction: Vector3;
  /** Where links leave the block. */
  outward: Vector3;
  turn: number;
  /** The bigger of the two versions. */
  height: number;
}

export interface Bounds {
  radius: number;
  top: number;
  /** Radius of the lowest floor, for the rings on the ground. */
  bottomRadius: number;
}

export interface Arrangement {
  floors: FloorPlace[];
  blocks: Map<string, BlockPlace>;
  bounds: Bounds;
}

export interface LayoutOptions {
  /** 0 is 3D, 1 is 2D; in between the tree unfolds. */
  flatness: number;
  spread: number;
  rise: number;
}

/** Points that have to be in view to see these floors, or all of them. */
export function cornersOf({ floors, blocks }: Arrangement, only: FloorPlace | null): Vector3[] {
  const places = only ? [only] : floors;
  const rings = places.flatMap(({ y, radius }) =>
    [0, 0.5, 1, 1.5].map(
      (turn) => new Vector3(Math.cos(turn * Math.PI), 0, Math.sin(turn * Math.PI))
        .multiplyScalar(radius).setY(y),
    ),
  );
  const heights = new Set(places.map(({ y }) => y));
  const corners = [...blocks.values()]
    .filter(({ position }) => heights.has(position.y))
    .flatMap(({ position, height }) =>
      [-0.7, 0.7].flatMap((x) =>
        [-0.7, 0.7].flatMap((z) =>
          [0, height].map((y) =>
            new Vector3(x * BLOCK_WIDTH, y, z * BLOCK_WIDTH).add(position),
          ),
        ),
      ),
    );
  return [...rings, ...corners];
}

/** Radius of a ring that has room for so many blocks. */
const ringRadius = (count: number): number => Math.max(4.7, 3 + count * 0.62);

/** Places floors around the trunk, or in rows on a plane, or anywhere between the two. */
export function arrange(
  model: SceneModel,
  { flatness, spread, rise }: LayoutOptions,
  scale = scaleOf(model),
): Arrangement {
  const flat = ease(flatness);
  const { floors } = model;
  const byFloor = new Map<string, SceneBlock[]>(floors.map((floor) => [floor.id, []]));
  for (const block of model.blocks) byFloor.get(block.floor)?.push(block);
  const tallest = floors.map((floor) =>
    Math.max(0, ...(byFloor.get(floor.id) ?? []).map((block) => blockHeight(block, scale))),
  );

  const heights: number[] = [];
  for (let index = floors.length - 1, y = 0; index >= 0; index -= 1) {
    heights[index] = y;
    y += Math.max(MIN_FLOOR_GAP, (tallest[index] ?? 0) + 1.4) * rise;
  }

  const places: FloorPlace[] = [];
  const blocks = new Map<string, BlockPlace>();
  for (const [index, floor] of floors.entries()) {
    const own = byFloor.get(floor.id) ?? [];
    const count = own.length;
    const ring = floor.core ? 0 : ringRadius(count);
    const start = floor.detached && count === 2 ? 2.5 : -0.4 * index;
    // Rows lean left and right in turn, so that branches of two floors do not cover each other.
    const left = index % 2 === 1 ? Math.ceil(count / 2) : Math.floor(count / 2);
    const y = GROUND + (heights[index] ?? 0);
    let widest = 0;

    for (const [at, block] of own.entries()) {
      const angle = (at / count) * Math.PI * 2 + start;
      const distance = ring * (count > 5 && at % 2 === 1 ? 0.74 : 1);
      const side = at < left ? at - left : at - left + 1;
      const row = floor.core ? 0 : side * ROW_STEP - Math.sign(side) * 1.2;
      widest = Math.max(widest, Math.abs(row));
      const position = new Vector3(
        mix(Math.cos(angle) * distance, row, flat) * spread,
        y,
        Math.sin(angle) * distance * (1 - flat) * spread,
      );
      const reach = Math.hypot(position.x, position.z);
      const direction =
        reach > 0.01
          ? position.clone().setY(0).divideScalar(reach)
          : new Vector3(0.6, 0, 0.8);
      const outward = direction
        .clone()
        .lerp(new Vector3(Math.sign(row || 1) * 0.7, 0, 0.7), flat)
        .normalize();
      const turn = floor.core
        ? 0
        : Math.atan2(Math.sin(-angle), Math.cos(-angle)) * (1 - flat);
      blocks.set(block.id, { position, direction, outward, turn, height: blockHeight(block, scale) });
    }
    places.push({
      floor,
      y,
      radius: mix(ring, widest, flat) * spread,
      isLowest: index === floors.length - 1,
    });
  }

  return {
    floors: places,
    blocks,
    bounds: {
      radius: Math.max(0, ...places.map((place) => place.radius)),
      top: places[0]?.y ?? 0,
      bottomRadius: (places.at(-1)?.radius ?? 0) * (1 - flat),
    },
  };
}
