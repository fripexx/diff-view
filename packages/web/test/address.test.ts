import { describe, expect, it } from 'vitest';
import { readLook, writeLook } from '@/features/explore/model/address';

describe('address', () => {
  it('keeps the look and everything else', () => {
    const look = { view: 'floors', allLinks: true, lens: 'rules' } as const;
    const search = writeLook('?mode=design&base=main', look);
    expect(search).toBe('?mode=design&base=main&view=floors&links=all&highlight=violations');
    expect(readLook(search)).toEqual(look);
  });

  it('leaves out usual values', () => {
    const usual = readLook('');
    expect(usual).toEqual({ view: 'tree', allLinks: false, lens: 'diff' });
    expect(writeLook('?view=2d&links=all', usual)).toBe('');
  });

  it('understands old names of the views', () => {
    const viewOf = (search: string) => readLook(search).view;
    expect(viewOf('?view=2d')).toBe('floors');
    expect(viewOf('?view=3d')).toBe('tree');
    expect(viewOf('?view=scheme')).toBe('scheme');
    expect(viewOf('?view=other')).toBe('tree');
  });
});
