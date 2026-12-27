import { describe, expect, it } from 'vitest';
import { readLook, writeLook } from '@/features/explore/model/address';

describe('address', () => {
  it('keeps the look and everything else', () => {
    const look = { view: 'floors', allLinks: true, lens: 'rules', direction: 'up', weight: true } as const;
    const search = writeLook('?mode=design&base=main', look);
    expect(search).toBe('?mode=design&base=main&view=floors&links=all&highlight=violations&direction=up&weight=on');
    expect(readLook(search)).toEqual(look);
  });

  it('keeps dead ends only in review', () => {
    expect(readLook('?highlight=dead-ends').lens).toBe('dead');
    expect(readLook('?highlight=dead-ends&mode=design').lens).toBe('diff');
    expect(writeLook('', { ...readLook(''), lens: 'dead' })).toBe('?highlight=dead-ends');
  });

  it('leaves out usual values', () => {
    const usual = readLook('');
    expect(usual).toEqual({ view: 'tree', allLinks: false, lens: 'diff', direction: null, weight: null });
    expect(readLook('?weight=off').weight).toBe(false);
    expect(writeLook('?weight=on', { ...usual, weight: false })).toBe('');
    expect(writeLook('?direction=up', { ...usual, direction: 'right' })).toBe('');
    expect(readLook('?direction=other').direction).toBeNull();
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
