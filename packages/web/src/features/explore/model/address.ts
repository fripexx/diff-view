import type { SceneState } from '@/shared/scene';

/** The part of the state that the address keeps, so a page can be reloaded or opened by a link. */
export interface Look {
  isFlat: boolean;
  allLinks: boolean;
  lens: SceneState['lens'];
}

export const LENS_OF = { changes: 'diff', violations: 'rules' } as const;

export function readLook(search: string): Look {
  const params = new URLSearchParams(search);
  return {
    isFlat: params.get('view') === '2d',
    allLinks: params.get('links') === 'all',
    lens: params.get('highlight') === 'violations' ? 'rules' : 'diff',
  };
}

/** Usual values are left out. Everything else in the address stays. */
export function writeLook(search: string, { isFlat, allLinks, lens }: Look): string {
  const params = new URLSearchParams(search);
  const put = (key: string, value: string | null): void => {
    if (value === null) params.delete(key);
    else params.set(key, value);
  };
  put('view', isFlat ? '2d' : null);
  put('links', allLinks ? 'all' : null);
  put('highlight', lens === 'rules' ? 'violations' : null);
  const text = params.toString();
  return text && `?${text}`;
}
