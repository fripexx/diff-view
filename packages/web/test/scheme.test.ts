import { describe, expect, it } from 'vitest';
import { linearTimeline } from '@/shared/scene';
import {
  arrangeScheme,
  lookAtScheme,
  placeLabels,
  placeScheme,
  routeLink,
  type Box,
  type SchemeItem,
  type SchemeLink,
  type SchemeModel,
  type SchemePlaces,
  type SchemeState,
} from '@/shared/scheme';

const item = (id: string, rows: string[] | null = null): SchemeItem => ({
  ...{ id, label: id, title: id, icon: 'file', color: 'app', figure: '', change: '', status: null, ghost: false, dead: null },
  description: { text: '', isGuess: false, source: '' },
  rows:
    rows?.map((row) => ({
      ...{ id: `${id}/${row}`, label: row, title: row, icon: 'file' as const, figure: '', status: null, ghost: false as const, dead: null },
    })) ?? null,
});
const link = (from: string, to: string, change: Partial<SchemeLink> = {}): SchemeLink => ({
  ...{ id: `${from}>${to}`, from, to, imports: 1, name: '', status: null, bad: false },
  ...{ quiet: to.includes('/'), cycle: false, move: false, dead: null },
  ...change,
});
const column = (id: string, items: SchemeItem[]) => ({
  ...{ id, label: id, count: items.length, canSelect: true, canAdd: false, items },
});
const many = (prefix: string, count: number): SchemeItem[] =>
  Array.from({ length: count }, (_, index) => item(`${prefix}${index}`));

const model: SchemeModel = {
  isWhole: true,
  columns: [
    column('pages', many('p', 4)),
    column('features', many('f', 40)),
    column('shared', [
      item('ui', Array.from({ length: 30 }, (_, index) => `e${index}`)),
      item('lib', ['date', 'text']),
      item('api', ['http']),
    ]),
  ],
  links: [
    link('p0', 'f39'),
    link('p3', 'f0'),
    link('p0', 'ui/e1', { name: 'e1' }),
    link('ui/e1', 'lib/date'),
    link('lib/text', 'api/http', { bad: true }),
  ],
};
const everyId = model.columns.flatMap(({ items }) =>
  items.flatMap(({ id, rows }) => [id, ...(rows ?? []).map((row) => row.id)]),
);
const normal = { cards: 1, columns: 1, descriptions: true };
const arranged = arrangeScheme(model);

const overlap = (a: Box, b: Box): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Who stands above or to the left of whom. */
const orderOf = ({ boxes }: SchemePlaces): string[] =>
  [...boxes].sort(([, a], [, b]) => a.x - b.x || a.y - b.y).map(([id]) => id);

describe('layout of the scheme', () => {
  const variants = [1, 2].flatMap((cards) =>
    [0.9, 2].flatMap((columns) =>
      [true, false].map((descriptions) => ({ cards, columns, descriptions })),
    ),
  );

  it.each(variants)('has no overlaps and keeps the order: %o', (size) => {
    const places = placeScheme(arranged, size);
    expect([...places.boxes.keys()].sort()).toEqual([...everyId].sort());
    const items = model.columns.flatMap(({ items: own }) => own.map(({ id }) => id));
    for (const [index, a] of items.entries()) {
      for (const b of items.slice(index + 1)) {
        expect(overlap(places.boxes.get(a)!, places.boxes.get(b)!), `${a} ${b}`).toBe(false);
      }
    }
    expect(orderOf(places)).toEqual(orderOf(placeScheme(arranged, normal)));
    for (const { x, y, width, height } of places.boxes.values()) {
      expect(Math.min(x, y)).toBeGreaterThanOrEqual(0);
      expect(x + width).toBeLessThanOrEqual(places.width + 0.01);
      expect(y + height).toBeLessThanOrEqual(places.height + 0.01);
    }
  });

  it('moves cards apart by the rule of the design system and keeps their size', () => {
    const [first, second] = arranged[0]!.lanes[0]!;
    const gapAt = (cards: number, descriptions: boolean): number => {
      const { boxes } = placeScheme(arranged, { cards, columns: 1, descriptions });
      const [a, b] = [boxes.get(first!.id)!, boxes.get(second!.id)!];
      expect(a.height).toBe(descriptions ? 116 : 62);
      return b.y - a.y - a.height;
    };
    expect([gapAt(1, true), gapAt(2, true), gapAt(2, false)]).toEqual([16, 148, 94]);
    const widthAt = (columns: number): number => {
      const [a, b] = placeScheme(arranged, { ...normal, columns }).columns;
      return b!.x - a!.x - a!.width;
    };
    expect([widthAt(0.9), widthAt(1), widthAt(2)].map(Math.round)).toEqual([57, 90, 420]);
  });

  it('keeps the rows of a frame together', () => {
    const { boxes } = placeScheme(arranged, { cards: 2, columns: 2, descriptions: true });
    const frame = boxes.get('ui')!;
    expect(boxes.get('ui/e0')!.y - frame.y).toBe(80);
    expect(boxes.get('ui/e1')!.y - boxes.get('ui/e0')!.y).toBe(36);
    expect(boxes.get('ui/e29')!.y + 36).toBe(frame.y + frame.height);
  });

  it('puts a long column in several lanes, but a short scheme in one', () => {
    expect(arranged[1]!.lanes.length).toBeGreaterThan(1);
    const small = arrangeScheme({ columns: [column('a', many('a', 3)), column('b', many('b', 4))], links: [], isWhole: true });
    expect(small.map(({ lanes }) => lanes.length)).toEqual([1, 1]);
  });

  it('leads a line to the right, and a line back to the right side', () => {
    const box = (x: number, y: number): Box => ({ x, y, width: 240, height: 100 });
    expect(routeLink(box(0, 0), box(400, 200)).tip).toBe('M400 250l-9 -5v10z');
    expect(routeLink(box(400, 200), box(0, 0)).tip).toBe('M240 50l9 -5v10z');
    expect(routeLink(box(0, 0), box(0, 300)).tip).toBe('M240 350l9 -5v10z');
  });
});

describe('look of the scheme', () => {
  const usual: SchemeState = {
    ...{ selected: null, hovered: null, found: null, column: null, lens: 'diff', band: null },
    ...{ allLinks: false, plainLinks: true, onlyChanged: false },
    ...{ time: 1, timeline: linearTimeline },
  };
  const shown = (state: Partial<SchemeState>): string[] =>
    [...lookAtScheme(model, { ...usual, ...state }).links]
      .filter(([, look]) => look.isShown)
      .map(([id]) => id);

  it('hides links to elements until somebody asks for them', () => {
    const plain = ['p0>f39', 'p3>f0'];
    expect(shown({})).toEqual([...plain, 'lib/text>api/http']);
    expect(shown({ selected: 'p0' })).toContain('p0>ui/e1');
    expect(shown({ hovered: 'ui/e1' })).toEqual(expect.arrayContaining(['p0>ui/e1', 'ui/e1>lib/date']));
    expect(shown({ selected: 'ui' })).toContain('p0>ui/e1');
    expect(shown({ allLinks: true })).toHaveLength(5);
    expect(shown({ plainLinks: false })).toEqual(['lib/text>api/http']);
  });

  it('lights the selected one with its neighbours and the frames around them', () => {
    const { items } = lookAtScheme(model, { ...usual, selected: 'p0' });
    const lit = [...items].filter(([, look]) => look.isLit).map(([id]) => id);
    expect(lit.sort()).toEqual(['f39', 'p0', 'ui', 'ui/e1']);
    expect(items.get('p0')!.isSelected).toBe(true);
    const all = lookAtScheme(model, { ...usual, selected: 'unknown' }).items;
    expect([...all.values()].every((look) => look.isLit)).toBe(true);
  });

  it('names links of the selected card with the element and the number of imports', () => {
    const { boxes } = placeScheme(arranged, normal);
    const routes = new Map(
      model.links.map((one) => [one.id, routeLink(boxes.get(one.from)!, boxes.get(one.to)!)]),
    );
    const state = { ...usual, selected: 'p0' };
    const labels = placeLabels(model.links, lookAtScheme(model, state), routes, state);
    expect(labels.map(({ text }) => text).sort()).toEqual(['1', 'e1 · 1']);
  });

  it('brings dead ends forward, and only them', () => {
    const dead = (level: number) => ({
      ...{ level, levels: [level], word: '', isTag: false, isMaybe: false, isCut: level > 1 },
    });
    const cut: SchemeModel = {
      isWhole: true,
      columns: [
        column('a', [{ ...item('start'), dead: dead(2) }, item('used')]),
        column('b', [{ ...item('chained'), dead: dead(1) }]),
      ],
      links: [
        link('start', 'chained', { dead: { levels: [2], isWhole: true } }),
        link('used', 'chained', { bad: true }),
      ],
    };
    const at = (change: Partial<SchemeState> = {}) => {
      const { items, links } = lookAtScheme(cut, { ...usual, lens: 'dead', ...change });
      const pick = (test: (id: string) => boolean | undefined) => [...items.keys()].filter(test);
      return {
        lit: pick((id) => items.get(id)?.isLit),
        cut: pick((id) => items.get(id)?.isCut),
        tones: [...links.values()].map((look) => look.tone),
      };
    };
    // Violations have no colour here.
    expect(at()).toEqual({ lit: ['start', 'chained'], cut: ['start'], tones: ['dead', null] });
    expect(at({ band: 1 })).toMatchObject({ lit: ['chained'], cut: [] });
    expect(at({ lens: 'diff' })).toMatchObject({ cut: [], tones: [null, 'bad'] });
    const none = lookAtScheme(model, { ...usual, lens: 'dead' }).items;
    expect([...none.values()].every((look) => look.isLit)).toBe(true);
  });

  it('marks what the branch has done, step by step', () => {
    const review: SchemeModel = {
      isWhole: true,
      columns: [
        column('a', [{ ...item('new'), status: 'added' }, { ...item('gone'), status: 'removed' }]),
        column('b', [{ ...item('ghost'), status: 'moved', ghost: true }, item('ui', ['Button'])]),
      ],
      links: [
        link('new', 'ui/Button', { status: 'added', name: 'Button', imports: 2 }),
        link('gone', 'ui/Button', { status: 'removed' }),
        link('ghost', 'new', { move: true }),
      ],
    };
    const at = (time: number, change: Partial<SchemeState> = {}) => {
      const { items, links } = lookAtScheme(review, { ...usual, plainLinks: false, time, ...change });
      return {
        marks: [...items].flatMap(([id, look]) => (look.isShown && look.mark ? [`${id} ${look.mark}`] : [])),
        links: [...links.values()].filter((look) => look.isShown).map((look) => look.tone),
      };
    };
    expect(at(0)).toEqual({ marks: [], links: [] });
    // New links into the shared layer are visible without any selection.
    expect(at(1).links).toEqual(['added', 'removed', 'moved']);
    expect(at(1).marks).toEqual(['new added', 'gone removed', 'ghost was']);
    expect(at(1, { lens: 'rules' }).links).toEqual([]);
    const { items } = lookAtScheme(review, { ...usual, onlyChanged: true });
    expect([...items].filter(([, look]) => !look.isShown)).toEqual([]);
    const { items: kept } = lookAtScheme(model, { ...usual, onlyChanged: true });
    expect([...kept.values()].some((look) => look.isShown)).toBe(false);
  });

  it('keeps cards in place while new links are drawn, and keeps empty columns', () => {
    const drawn = { ...model, links: [...model.links, link('p3', 'f0', { status: 'added' })] };
    const order = (of: SchemeModel) =>
      arrangeScheme(of, { isCalm: true }).map(({ lanes }) => lanes.map((lane) => lane.map(({ id }) => id)));
    expect(order(drawn)).toEqual(order(model));
    const empty = { ...model, columns: [...model.columns, column('empty', [])] };
    const { boxes, columns } = placeScheme(arrangeScheme(empty), { cards: 2, columns: 2, descriptions: true });
    expect(columns.at(-1)?.width).toBeGreaterThan(0);
    expect([...boxes.values()].every(({ x, y }) => Number.isFinite(x + y))).toBe(true);
  });
});
