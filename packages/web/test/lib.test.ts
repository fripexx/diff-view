import { describe, expect, it } from 'vitest';
import { highlight, plural, signed } from '@/shared/lib';
import { arrange, blockHeight, scaleOf } from '@/shared/scene/layout';
import type { SceneBlock, SceneModel } from '@/shared/scene';

describe('highlight', () => {
  it('keeps every character and every line', () => {
    const text = "import { a } from 'b';\n/* two\nlines */\nconst t = `x\n${1}`; // 'end'\n\nreturn 42";
    const lines = highlight(text);
    expect(lines.map((line) => line.map((token) => token.text).join('')).join('\n')).toBe(text);
    expect(lines[2]?.[0]).toEqual({ type: 'comment', text: 'lines */' });
  });

  it('does not find keywords inside words, also Ukrainian ones', () => {
    expect(highlight('reimport fromage якimport')[0]).toEqual([
      { type: 'text', text: 'reimport fromage якimport' },
    ]);
  });
});

describe('text', () => {
  it('uses the right form after a number', () => {
    const files = [1, 3, 5, 11, 12, 21, 22, 114].map((n) => plural(n, 'файл', 'файли', 'файлів'));
    expect(files).toEqual([
      '1 файл',
      '3 файли',
      '5 файлів',
      '11 файлів',
      '12 файлів',
      '21 файл',
      '22 файли',
      '114 файлів',
    ]);
    expect([signed(1200), signed(-3), signed(0)]).toEqual(['+1\u00a0200', '−3', '0']);
  });
});

describe('layout', () => {
  const block = (id: string, floor: string, lines: number): SceneBlock => ({
    ...{ id, floor, label: id, status: null, movedFrom: null, ghost: false, action: null, dead: null },
    slabs: [{ id, before: lines, after: lines, status: null }],
  });
  const floor = (id: string) => ({
    ...{ id, label: id, note: '', core: false, detached: false },
    ...{ canEnter: false, canAdd: false },
  });
  const model: SceneModel = {
    floors: [floor('top'), floor('low')],
    blocks: [...'abcdefgh'].map((id, at) => block(id, at % 2 ? 'low' : 'top', 100 * (at + 1))),
    links: [],
    showAllLinks: false,
    linesPerUnit: 170,
  };

  it('stacks floors from the top one down and keeps blocks apart', () => {
    for (const flatness of [0, 1]) {
      const { floors, blocks } = arrange(model, { flatness, spread: 1, rise: 1 });
      expect(floors[0]?.y).toBeGreaterThan(floors[1]?.y ?? Infinity);
      const places = [...blocks.values()].map((place) => place.position);
      for (const [index, a] of places.entries()) {
        for (const b of places.slice(index + 1)) expect(a.distanceTo(b)).toBeGreaterThan(1.55);
      }
    }
  });

  it('makes height proportional to lines of code', () => {
    const scale = scaleOf(model);
    const [small, big] = [block('s', 'low', 200), block('b', 'low', 800)];
    expect(blockHeight(big, scale) / blockHeight(small, scale)).toBeCloseTo(4, 0);
  });
});
