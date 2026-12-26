import type { SceneState } from '@/shared/scene';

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
}

export const LENS_OF = { changes: 'diff', violations: 'rules', 'dead-ends': 'dead' } as const;
const NAMES = { diff: null, rules: 'violations', dead: 'dead-ends' } as const;

export function readLook(search: string): Look {
  const params = new URLSearchParams(search);
  const lens = Object.entries(LENS_OF).find(([name]) => name === params.get('highlight'))?.[1];
  // A design has no running application, so nothing can be said about what it reaches.
  const isHidden = lens === 'dead' && params.get('mode') === 'design';
  return {
    view: parseView(params.get('view')),
    allLinks: params.get('links') === 'all',
    lens: lens === undefined || isHidden ? 'diff' : lens,
  };
}

/** Usual values are left out. Everything else in the address stays. */
export function writeLook(search: string, { view, allLinks, lens }: Look): string {
  const params = new URLSearchParams(search);
  const put = (key: string, value: string | null): void => {
    if (value === null) params.delete(key);
    else params.set(key, value);
  };
  put('view', view === 'tree' ? null : view);
  put('links', allLinks ? 'all' : null);
  put('highlight', NAMES[lens]);
  const text = params.toString();
  return text && `?${text}`;
}
