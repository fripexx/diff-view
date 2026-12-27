import type { SceneState } from '@/shared/scene';
import { DIRECTIONS, type Direction } from '@/shared/scheme';

/** Three ways to look at the same project. */
export type View = 'tree' | 'floors' | 'scheme';

const VIEWS: readonly View[] = ['tree', 'floors', 'scheme'];

/** `2d` and `3d` are how the first two were called before. */
export function parseView(name: string | null): View {
  if (name === '2d') return 'floors';
  return VIEWS.find((view) => view === name) ?? 'tree';
}

/** The part of the state that the address keeps, so a page can be reloaded or opened by a link. */
export interface Look {
  view: View;
  allLinks: boolean;
  lens: SceneState['lens'];
  /** Where links of the scheme go; null when the address does not say it. */
  direction: Direction | null;
  /** Heights in the scheme show lines of code; null when the address does not say it. */
  weight: boolean | null;
}

export const LENS_OF = { changes: 'diff', violations: 'rules', 'dead-ends': 'dead' } as const;
const NAMES = { diff: null, rules: 'violations', dead: 'dead-ends' } as const;

const SWITCH = new Map([
  ['on', true],
  ['off', false],
]);

export function readLook(search: string): Look {
  const params = new URLSearchParams(search);
  const lens = Object.entries(LENS_OF).find(([name]) => name === params.get('highlight'))?.[1];
  // A design has no running application, so nothing can be said about what it reaches.
  const isHidden = lens === 'dead' && params.get('mode') === 'design';
  return {
    view: parseView(params.get('view')),
    allLinks: params.get('links') === 'all',
    lens: lens === undefined || isHidden ? 'diff' : lens,
    direction: DIRECTIONS.find((name) => name === params.get('direction')) ?? null,
    weight: SWITCH.get(params.get('weight') ?? '') ?? null,
  };
}

/** Usual values are left out. Everything else in the address stays. */
export function writeLook(search: string, look: Look): string {
  const { view, allLinks, lens, direction, weight } = look;
  const params = new URLSearchParams(search);
  const put = (key: string, value: string | null): void => {
    if (value === null) params.delete(key);
    else params.set(key, value);
  };
  put('view', view === 'tree' ? null : view);
  put('links', allLinks ? 'all' : null);
  put('highlight', NAMES[lens]);
  put('direction', direction === 'right' ? null : direction);
  put('weight', weight ? 'on' : null);
  const text = params.toString();
  return text && `?${text}`;
}
