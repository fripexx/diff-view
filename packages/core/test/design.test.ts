import { describe, expect, it } from 'vitest';
import {
  addOperation,
  applyOperations,
  comparePlan,
  createLinkCheck,
  DraftError,
  evaluateDraft,
  isPlanMet,
  planSchema,
  rebaseOperations,
  toOperations,
  toPlan,
  type Operation,
  type Rule,
} from '../src/index.js';
import { graphOf } from './draft.js';

const layers = [
  { name: 'app', sliced: false },
  { name: 'pages', sliced: true },
  { name: 'features', sliced: true },
  { name: 'entities', sliced: true },
  { name: 'shared', sliced: false },
];
const names = layers.map((layer) => layer.name);
const sliced = layers.filter((layer) => layer.sliced).map((layer) => layer.name);
const rules: Rule[] = [
  {
    ...{ id: 'direction', type: 'layer-access', title: '', severity: 'error' },
    allow: Object.fromEntries(names.map((name, at) => [name, names.slice(at + 1)])),
  },
  { id: 'isolation', type: 'isolated-modules', title: '', severity: 'error', layers: sliced },
  { id: 'cycles', type: 'module-cycles', title: '', severity: 'warn', layers: sliced },
];

const FILES = {
  'app/providers/root.ts': { imports: ['pages/home/index.ts'] },
  'pages/home/index.ts': { imports: ['features/chat/index.ts', 'entities/user/index.ts'] },
  'features/chat/index.ts': { imports: ['entities/user/index.ts', 'shared/ui/index.ts'] },
  'entities/user/index.ts': { imports: ['shared/api/index.ts'] },
  'shared/ui/index.ts': 'ui',
  'shared/api/index.ts': 'api',
};
const base = graphOf(FILES);
const design = (...steps: Operation[]): Operation[] =>
  steps.reduce<Operation[]>((list, step) => addOperation(base, list, step, layers), []);
const check = (operations: Operation[]) =>
  evaluateDraft(base, operations, { layers, rules }).violations.current.map(
    ({ status, violation }) => `${status} ${violation.rule}`,
  );

const WISHLIST: Operation[] = [
  { type: 'add-module', module: 'entities/wish', about: 'Книжка, яку хочуть прочитати' },
  { type: 'add-link', from: 'entities/wish', to: 'shared/api' },
  { type: 'add-module', module: 'features/wishlist' },
  { type: 'add-link', from: 'features/wishlist', to: 'entities/wish' },
  { type: 'add-link', from: 'pages/home', to: 'features/wishlist' },
];

describe('draft', () => {
  it('shows planned modules and links as added', () => {
    const { diff } = evaluateDraft(base, design(...WISHLIST), { layers, rules });
    expect(diff.nodes.filter((node) => node.status === 'added').map((node) => node.id)).toEqual([
      'slice:entities/wish',
      'slice:features/wishlist',
    ]);
    expect(diff.edges.modules.map(({ from, to, status }) => `${status} ${from} ${to}`)).toEqual([
      'added slice:entities/wish slice:shared/api',
      'added slice:features/wishlist slice:entities/wish',
      'added slice:pages/home slice:features/wishlist',
    ]);
    expect(diff.size.after).toEqual(diff.size.before);
  });

  it('checks a planned link like a real import', () => {
    expect(check(design(...WISHLIST))).toEqual([]);
    expect(check(design({ type: 'add-link', from: 'entities/user', to: 'features/chat' }))).toEqual([
      'new direction',
      'new cycles',
    ]);
  });

  it('reports links to a removed module until they are removed too', () => {
    const removed = design({ type: 'remove-module', module: 'features/chat' });
    expect(check(removed)).toEqual(['new removed-module']);
    const cut = addOperation(
      base,
      design({ type: 'remove-link', from: 'pages/home', to: 'features/chat' }),
      { type: 'remove-module', module: 'features/chat' },
      layers,
    );
    // Removing the module replaces steps about its links, so the link is reported again.
    expect(check(cut)).toEqual(['new removed-module']);
  });

  it('keeps totals of layers right when a module goes', () => {
    const { graph } = applyOperations(
      base,
      design({ type: 'remove-module', module: 'features/chat' }),
      layers,
    );
    expect(graph.nodes.find((node) => node.id === 'layer:features')).toMatchObject({ files: 0, loc: 0 });
    expect(graph.nodes.some((node) => node.path.startsWith('features/chat'))).toBe(false);
  });

  it('drops steps that cancel each other', () => {
    expect(design(...WISHLIST, { type: 'remove-module', module: 'features/wishlist' })).toEqual(
      WISHLIST.slice(0, 2),
    );
    const chat: Operation = { type: 'remove-module', module: 'features/chat' };
    expect(design(chat, { type: 'add-module', module: 'features/chat' })).toEqual([]);
    const link = { from: 'pages/home', to: 'entities/user' };
    expect(design({ type: 'remove-link', ...link }, { type: 'add-link', ...link })).toEqual([]);
  });

  it('describes planned and existing modules', () => {
    const steps = design(
      { type: 'add-module', module: 'features/a' },
      { type: 'describe', module: 'features/a', about: 'нова' },
      { type: 'describe', module: 'entities/user', about: 'стара' },
    );
    expect(steps).toEqual([
      { type: 'add-module', module: 'features/a', about: 'нова' },
      { type: 'describe', module: 'entities/user', about: 'стара' },
    ]);
  });

  it.each<[string, Operation]>([
    ['a module that exists', { type: 'add-module', module: 'features/chat' }],
    ['an unknown layer', { type: 'add-module', module: 'wrong/a' }],
    ['a layer without a name', { type: 'add-module', module: 'features' }],
    ['a path', { type: 'add-module', module: 'features/../a' }],
    ['a nested name', { type: 'add-module', module: 'features/a/b' }],
    ['a link that exists', { type: 'add-link', from: 'pages/home', to: 'features/chat' }],
    ['a link to itself', { type: 'add-link', from: 'pages/home', to: 'pages/home' }],
    ['a link to nowhere', { type: 'add-link', from: 'pages/home', to: 'features/none' }],
    ['cutting a missing link', { type: 'remove-link', from: 'shared/ui', to: 'shared/api' }],
  ])('refuses %s', (_, step) => {
    expect(() => design(step)).toThrow(DraftError);
  });

  it('moves to a newer base without steps that are done there', () => {
    const newer = graphOf({ ...FILES, 'entities/wish/index.ts': 'wish' });
    const { operations, dropped } = rebaseOperations(newer, WISHLIST, layers);
    expect(dropped).toEqual([WISHLIST[0]]);
    expect(operations).toEqual(WISHLIST.slice(1));
  });

  it('says in advance which rules a link would break', () => {
    const broken = createLinkCheck(base, { layers, rules });
    expect(broken('features/chat', 'shared/api')).toEqual([]);
    expect(broken('entities/user', 'pages/home')).toEqual(['direction', 'cycles']);
    expect(broken('shared/ui', 'shared/api')).toEqual([]);
  });
});

describe('plan', () => {
  const head = {
    ...{ number: 1, project: 'demo', created: '2026-01-01T00:00:00Z', preset: 'fsd' },
    base: { ref: 'main', commit: 'abc' },
  };
  const operations = design(
    ...WISHLIST,
    { type: 'remove-link', from: 'pages/home', to: 'entities/user' },
    { type: 'describe', module: 'entities/user', about: 'Читач' },
  );
  const plan = toPlan(head, operations);

  it('turns into the same draft again', () => {
    const again = design(...toOperations(planSchema.parse(JSON.parse(JSON.stringify(plan)))));
    expect(toPlan(head, again)).toEqual(plan);
    expect(applyOperations(base, again, layers)).toEqual(applyOperations(base, operations, layers));
  });

  it('refuses unknown fields and broken links', () => {
    expect(planSchema.safeParse({ ...plan, extra: 1 }).success).toBe(false);
    expect(planSchema.safeParse({ ...plan, connect: ['a b'] }).success).toBe(false);
    expect(planSchema.safeParse({ ...plan, version: 2 }).success).toBe(false);
  });

  const BUILT = {
    ...FILES,
    'pages/home/index.ts': { imports: ['features/chat/index.ts', 'features/wishlist/index.ts'] },
    'features/wishlist/index.ts': { imports: ['entities/wish/index.ts'] },
    'entities/wish/index.ts': { imports: ['shared/api/index.ts'] },
  };

  it('is met by code that follows it', () => {
    const result = comparePlan(plan, base, graphOf(BUILT), layers);
    expect(isPlanMet(result)).toBe(true);
    expect(result.done).toHaveLength(6);
  });

  it('finds what is missing, what is extra and what is different', () => {
    const { 'features/wishlist/index.ts': moved, ...rest } = BUILT;
    const actual = graphOf({
      ...rest,
      // In another layer than planned.
      'entities/wishlist/index.ts': moved,
      'pages/home/index.ts': { imports: ['features/chat/index.ts', 'entities/wishlist/index.ts'] },
      // The link goes the other way round.
      'entities/wish/index.ts': '',
      'shared/api/index.ts': { imports: ['entities/wish/index.ts'] },
      'features/extra/index.ts': { imports: ['shared/ui/index.ts'] },
      'features/chat/index.ts': {
        imports: ['entities/user/index.ts', 'shared/ui/index.ts', 'shared/api/index.ts'],
      },
    });
    const result = comparePlan(plan, base, actual, layers);
    expect(result.different).toEqual([
      {
        planned: { type: 'add-module', module: 'features/wishlist' },
        actual: { type: 'add-module', module: 'entities/wishlist' },
      },
      {
        planned: { type: 'add-link', from: 'entities/wish', to: 'shared/api' },
        actual: { type: 'add-link', from: 'shared/api', to: 'entities/wish' },
      },
    ]);
    expect(result.missing).toEqual([]);
    expect(result.extra).toEqual([
      { type: 'add-module', module: 'features/extra' },
      { type: 'add-link', from: 'features/chat', to: 'shared/api' },
    ]);
  });

  it('names a module that was not built once, without its links', () => {
    const { missing, extra } = comparePlan(plan, base, base, layers);
    expect(missing).toEqual([
      { type: 'add-module', module: 'entities/wish' },
      { type: 'add-module', module: 'features/wishlist' },
      { type: 'remove-link', from: 'pages/home', to: 'entities/user' },
    ]);
    expect(extra).toEqual([]);
  });
});
