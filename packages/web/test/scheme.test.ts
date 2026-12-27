import { describe, expect, it } from 'vitest';
import { linearTimeline } from '@/shared/scene';
import {
  arrangeScheme,
  DIRECTIONS,
  lookAtScheme,
  pickPerRow,
  placeLabels,
  placeScheme,
  routeCut,
  routeLink,
  weigh,
  type Box,
  type Direction,
  type SchemeItem,
  type SchemeLink,
  type SchemeModel,
  type SchemePlaces,
  type SchemeState,
} from '@/shared/scheme';

const item = (id: string, rows: string[] | null = null): SchemeItem => ({
  ...{ id, label: id, title: id, icon: 'file', color: 'app', figure: '', change: '', status: null, ghost: false, dead: null },
  description: { text: '', isGuess: false, source: '' },
  weight: null,
  rows:
    rows?.map((row) => ({
      weight: null,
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

describe('directions of the scheme', () => {
  const room = { width: 1000, height: 700 };
  const perRow = pickPerRow(model, room);
  const lay = (direction: Direction, change = {}) => {
    const inRows = direction === 'down' || direction === 'up';
    return placeScheme(arrangeScheme(model, { perRow: inRows ? perRow : null }), {
      ...{ ...normal, direction },
      ...change,
    });
  };
  /** How far a box is along the way of allowed links. */
  const along = ({ x, y, width, height }: Box, direction: Direction): [from: number, to: number] =>
    ({
      right: [x, x + width] as [number, number],
      left: [-x - width, -x] as [number, number],
      down: [y, y + height] as [number, number],
      up: [-y - height, -y] as [number, number],
    })[direction];
  const items = model.columns.flatMap((own) => own.items);
  const ends = [0.9, 1, 3].flatMap((columns) =>
    [1, 3].flatMap((cards) => [true, false].map((descriptions) => ({ cards, columns, descriptions }))),
  );

  it.each(DIRECTIONS)('%s: the same cards, no overlaps, layers in order', (direction) => {
    for (const size of ends) {
      const { boxes, columns, width, height } = lay(direction, size);
      expect([...boxes.keys()].sort()).toEqual([...everyId].sort());
      for (const [index, a] of items.entries()) {
        for (const b of items.slice(index + 1)) {
          expect(overlap(boxes.get(a.id)!, boxes.get(b.id)!), `${a.id} ${b.id}`).toBe(false);
        }
        const frame = boxes.get(a.id)!;
        const rows = (a.rows ?? []).map(({ id }) => boxes.get(id)!);
        for (const [at, row] of rows.entries()) {
          expect(row.x).toBeGreaterThanOrEqual(frame.x);
          expect(row.x + row.width).toBeLessThanOrEqual(frame.x + frame.width);
          expect(row.y + row.height).toBeLessThanOrEqual(frame.y + frame.height + 0.01);
          for (const other of rows.slice(at + 1)) expect(overlap(row, other)).toBe(false);
        }
      }
      for (const { x, y, width: own, height: tall } of boxes.values()) {
        expect(Math.min(x, y)).toBeGreaterThanOrEqual(-0.01);
        expect(x + own).toBeLessThanOrEqual(width + 0.01);
        expect(y + tall).toBeLessThanOrEqual(height + 0.01);
      }
      const layers = columns.map((area) => along(area, direction));
      for (const [index, [from]] of layers.slice(1).entries()) {
        expect(from).toBeGreaterThan(layers[index]![1]);
      }
    }
  });

  it.each(DIRECTIONS)('%s: every link has a line, and allowed ones go that way', (direction) => {
    const { boxes } = lay(direction);
    const routes = model.links.map(({ from, to }) =>
      routeLink(boxes.get(from)!, boxes.get(to)!, direction),
    );
    for (const { line } of routes) expect(line).toMatch(/^M[^Na-z]+$/);
    const [x1, y1, , , , , x2, y2] = routes[0]!.line.match(/-?[\d.]+/g)!.map(Number);
    const ways = { right: x2! - x1!, left: x1! - x2!, down: y2! - y1!, up: y1! - y2! };
    expect(ways[direction]).toBeGreaterThan(0);
    const [from, to] = [boxes.get('p0')!, boxes.get('f39')!].map((box) => along(box, direction));
    // A line leaves the edge and stops at the nearer edge of the other card.
    expect(ways[direction]).toBeCloseTo(to![0] - from![1] - 7, 3);
  });

  it('mirrors the usual scheme when it goes to the left', () => {
    const [right, left] = [lay('right'), lay('left')];
    for (const [id, box] of right.boxes) {
      const other = left.boxes.get(id)!;
      expect(other.x).toBeCloseTo(right.width - box.x - box.width, 6);
      expect(other.y).toBe(box.y);
    }
  });

  it('gives all layers one length of a row and takes the shape of the window into account', () => {
    const longest = (count: number): number =>
      Math.max(...arrangeScheme(model, { perRow: count }).flatMap(({ lanes }) => lanes.map((lane) => lane.length)));
    expect(longest(6)).toBe(6);
    expect(pickPerRow(model, { width: 1600, height: 600 })).toBeGreaterThan(
      pickPerRow(model, { width: 400, height: 900 }),
    );
  });

  it('puts up to six elements in a column of a frame and leads lines beside names', () => {
    const { boxes } = lay('down');
    const [ui, lib] = [boxes.get('ui')!, boxes.get('lib')!];
    expect([ui.width, lib.width]).toEqual([5 * 240, 240]);
    expect(ui.height).toBe(80 + 6 * 36);
    const [fifth, seventh] = [boxes.get('ui/e5')!, boxes.get('ui/e6')!];
    expect([fifth.x - ui.x, seventh.x - ui.x]).toEqual([16, 256]);
    const { inside, tip } = routeLink(boxes.get('p0')!, seventh, 'down');
    expect(tip).toBe('');
    expect(inside!.line.startsWith(`M${seventh.x - 8} ${ui.y}L`)).toBe(true);
    expect(routeCut(seventh, 'down').bar).toContain(`M${seventh.x - 12} `);
  });

  it('breaks a line before the card, from the side where links come', () => {
    const box = { x: 100, y: 100, width: 240, height: 116 };
    expect(routeCut(box, 'right').line).toBe('M100 158h-34');
    expect(routeCut(box, 'left').line).toBe('M340 158h34');
    expect(routeCut(box, 'down').line).toBe('M220 100v-34');
    expect(routeCut(box, 'up').line).toBe('M220 216v34');
  });
});

describe('weight in the scheme', () => {
  /** Lines as on a real project: many small ones and a few that are huge. */
  const linesOf = (index: number): number => [59, 185, 2177, 66, 121, 936, 390, 98][index % 8]!;
  const of = (after: number, before = after) => ({ before, after });
  const heavy: SchemeModel = {
    ...model,
    columns: model.columns.map((own) => ({
      ...own,
      items: own.items.map((one, at) => ({
        ...one,
        weight: of(linesOf(at)),
        rows: one.rows?.map((row, index) => ({ ...row, weight: of(linesOf(index) / 4) })) ?? null,
      })),
    })),
  };
  const weights = weigh(heavy);

  it('makes heights by the square root of lines, within limits', () => {
    const { boxes } = placeScheme(arrangeScheme(heavy, { weights }), { ...normal, weights });
    const heightOf = (id: string) => Math.round(boxes.get(id)!.height);
    expect([0, 1, 2].map((at) => heightOf(`p${at}`))).toEqual([62, 93, 320]);
    expect(heightOf('f5')).toBe(210);
    // Elements are on half of the scale: 15 lines are at the limit, 544 are not.
    expect([heightOf('ui/e0'), heightOf('ui/e2')]).toEqual([36, 80]);
    const rows = [...boxes].filter(([id]) => id.startsWith('ui/'));
    const inside = rows.reduce((sum, [, { height }]) => sum + height, 0);
    expect(boxes.get('ui')!.height).toBe(80 + inside);
  });

  it('does not stretch small projects and leaves out whoever has nothing to compare', () => {
    const small = weigh({
      ...{ links: [], isWhole: false },
      columns: [
        column('one', [
          { ...item('file'), weight: of(100) },
          item('neighbour'),
          { ...item('plan'), weight: of(0) },
          { ...item('gone'), weight: of(0, 400), status: 'removed' },
          { ...item('old'), weight: of(900, 225), ghost: true },
        ]),
      ],
    });
    expect(small.step).toBe(7);
    expect([...small.lines]).toEqual([['file', 100], ['gone', 400], ['old', 225]]);
    const one = [column('one', ['file', 'neighbour', 'plan', 'gone'].map((id) => item(id)))];
    const lanes = arrangeScheme({ columns: one, links: [], isWhole: false });
    const { boxes } = placeScheme(lanes, { ...normal, weights: small });
    expect([...boxes.values()].map(({ height }) => height)).toEqual([70, 78, 78, 140]);
  });

  it('has no overlaps in any direction and loses nobody', () => {
    const all = heavy.columns.flatMap((own) => own.items.map(({ id }) => id));
    for (const direction of DIRECTIONS) {
      const inRows = direction === 'down' || direction === 'up';
      const perRow = inRows ? pickPerRow(heavy, { width: 1000, height: 700 }, weights) : null;
      const lanes = arrangeScheme(heavy, { perRow, weights });
      for (const [cards, columns] of [[1, 0.9], [2, 2]] as const) {
        for (const descriptions of [true, false]) {
          const size = { cards, columns, descriptions, direction, weights };
          const { boxes, height, width } = placeScheme(lanes, size);
          expect([...boxes.keys()].sort()).toEqual([...everyId].sort());
          for (const [index, a] of all.entries()) {
            for (const b of all.slice(index + 1)) {
              expect(overlap(boxes.get(a)!, boxes.get(b)!), `${a} ${b}`).toBe(false);
            }
          }
          const rows = [...boxes].filter(([id]) => id.startsWith('ui/')).map(([, box]) => box);
          const frame = boxes.get('ui')!;
          for (const [index, row] of rows.entries()) {
            expect(row.y + row.height).toBeLessThanOrEqual(frame.y + frame.height + 0.01);
            for (const other of rows.slice(index + 1)) expect(overlap(row, other)).toBe(false);
          }
          for (const box of boxes.values()) {
            expect(box.x + box.width).toBeLessThanOrEqual(width + 0.01);
            expect(box.y + box.height).toBeLessThanOrEqual(height + 0.01);
          }
        }
      }
      // Cards of one row stand at the edge where links come in.
      if (!inRows) continue;
      const { boxes } = placeScheme(lanes, { ...normal, direction, weights });
      const edges = lanes[0]!.lanes[0]!.map(({ id }) => {
        const { y, height } = boxes.get(id)!;
        return Math.round(direction === 'down' ? y : y + height);
      });
      expect(new Set(edges).size).toBe(1);
      expect(edges.length).toBeGreaterThan(1);
    }
  });

  it('leads links to the middle of cards and rows', () => {
    const { boxes } = placeScheme(arrangeScheme(heavy, { weights }), { ...normal, weights });
    const [from, to] = [boxes.get('p2')!, boxes.get('ui/e2')!];
    const [start, end] = routeLink(from, to).line.match(/-?[\d.]+ -?[\d.]+/g)!.flatMap((pair, at, all) =>
      at === 0 || at === all.length - 1 ? [Number(pair.split(' ')[1])] : [],
    );
    expect(start).toBeCloseTo(from.y + from.height / 2, 3);
    expect(end).toBeCloseTo(to.y + to.height / 2, 3);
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
