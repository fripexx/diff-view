import { expect, it } from 'vitest';
import { mostConnected } from '../src/index.js';
import { plural } from '../src/summary.js';

it.each([
  [1, '1 файл'],
  [3, '3 файли'],
  [5, '5 файлів'],
  [11, '11 файлів'],
  [12, '12 файлів'],
  [21, '21 файл'],
  [112, '112 файлів'],
  [21182, '21 182 файли'],
])('declines %i', (value, text) => {
  expect(plural(value, 'файл', 'файли', 'файлів')).toBe(text);
});

it('orders modules by links, then by imports', () => {
  const edge = (from: string, to: string, imports: number) => ({
    from,
    to,
    imports,
    typeImports: 0,
    dynamicImports: 0,
    typeOnly: false,
    loading: 'static' as const,
  });
  expect(mostConnected([edge('a', 'b', 1), edge('a', 'c', 5)], 2)).toEqual([
    { id: 'a', incoming: 0, outgoing: 2, imports: 6 },
    { id: 'c', incoming: 1, outgoing: 0, imports: 5 },
  ]);
});
