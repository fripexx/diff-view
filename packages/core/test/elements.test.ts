import { describe, expect, it } from 'vitest';
import {
  addOperation,
  applyOperations,
  buildGraph,
  comparePlan,
  createLinkCheck,
  diffGraphs,
  elementId,
  parseGraph,
  rebaseOperations,
  toOperations,
  toPlan,
  type Graph,
  type Operation,
} from '../src/index.js';

const LAYERS = [
  { name: 'pages', sliced: true },
  { name: 'shared', sliced: false },
];

const PAGE = 'slice:pages/home';
const UI = 'segment:shared/ui';
const TEXT = elementId('shared/ui/Text');

const base = (): Graph =>
  buildGraph({
    project: { name: 'demo', preset: 'fsd', sourceRoot: '.' },
    containers: [
      { id: 'layer:pages', kind: 'layer', name: 'pages', parent: null, path: 'pages' },
      {
        ...{ id: PAGE, kind: 'slice', name: 'home', parent: 'layer:pages', path: 'pages/home' },
        description: { text: 'З файлу', source: 'readme', path: 'pages/home/README.md' },
      },
      { id: 'layer:shared', kind: 'layer', name: 'shared', parent: null, path: 'shared' },
      {
        ...{ id: UI, kind: 'segment', name: 'ui', parent: 'layer:shared', path: 'shared/ui' },
        description: null,
      },
    ],
    files: [
      ['pages/home/index.ts', PAGE],
      ['shared/ui/Text/index.ts', UI],
    ].map(([path = '', parent = '']) => ({
      ...{ id: `file:${path}`, kind: 'file' as const, name: 'index.ts', parent, path },
      ...{ loc: 1, hash: path },
    })),
    imports: [
      {
        ...{ from: 'file:pages/home/index.ts', to: 'file:shared/ui/Text/index.ts' },
        ...{ typeOnly: false, dynamic: false },
      },
    ],
    elements: [
      {
        ...{ id: TEXT, name: 'Text', kind: 'folder', parent: UI, path: 'shared/ui/Text', loc: 1 },
        ...{ files: ['file:shared/ui/Text/index.ts'], description: null },
      },
    ],
    elementLinks: [
      { from: PAGE, to: TEXT, imports: 1, names: [{ name: 'Text', typeOnly: false }], typeOnly: false, files: [{ id: 'file:pages/home/index.ts', imports: 1 }] },
    ],
    ...{ tests: [], externals: [], unresolved: [], skippedImports: [], excluded: [], warnings: [] },
  });

const design = (...operations: Operation[]) => applyOperations(base(), operations, LAYERS).graph;
const ends = (graph: Graph) => graph.elementLinks.map(({ from, to }) => [from, to]);

describe('elements in a graph', () => {
  it('rejects links to what is not there', () => {
    const graph = base();
    expect(() => parseGraph({ ...graph, elements: [] })).toThrow(/element link to a missing node/);
    expect(() => parseGraph({ ...graph, elements: [{ ...graph.elements[0], parent: 'x' }] })).toThrow(
      /bad element/,
    );
  });

  it('follows a draft', () => {
    expect(ends(design())).toEqual([[PAGE, TEXT]]);
    expect(ends(design({ type: 'remove-link', from: 'pages/home', to: 'shared/ui' }))).toEqual([]);

    const removed = design({ type: 'remove-module', module: 'shared/ui' });
    expect([removed.elements, removed.elementLinks]).toEqual([[], []]);

    const added = design(
      { type: 'add-module', module: 'pages/new' },
      { type: 'add-link', from: 'pages/new', to: 'shared/ui' },
    );
    // A design names the folder, so that is where the link leads.
    expect(ends(added)).toContainEqual(['slice:pages/new', UI]);
    expect(diffGraphs(base(), added).elementLinks).toMatchObject([
      { from: 'slice:pages/new', to: UI, status: 'added' },
    ]);
  });

  it('describes blocks of a draft, and what the person writes there replaces a README', () => {
    const graph = design(
      { type: 'add-module', module: 'pages/new', about: 'Навіщо' },
      { type: 'add-module', module: 'pages/silent' },
      { type: 'describe', module: 'pages/home', about: 'Нотатка' },
      { type: 'describe', module: 'shared/ui', about: 'Деталі екрана' },
    );
    const about = (id: string) => {
      const node = graph.nodes.find((item) => item.id === id);
      return node?.kind === 'file' ? undefined : node?.description;
    };
    expect(about('slice:pages/new')).toEqual({ text: 'Навіщо', source: 'draft' });
    expect(about('slice:pages/silent')).toBeNull();
    expect(about(PAGE)).toEqual({ text: 'Нотатка', source: 'draft' });
    expect(about(UI)).toEqual({ text: 'Деталі екрана', source: 'draft' });
  });
});

describe('links of a draft to elements', () => {
  const BUTTON = elementId('shared/ui/Button');
  /** The page takes both elements, one of them through the index of the whole folder. */
  const wide = (): Graph => {
    const graph = base();
    const [text] = graph.elements;
    const [page] = graph.nodes.filter((node) => node.id === 'file:pages/home/index.ts');
    const file = (path: string) => ({ ...page!, id: `file:${path}`, path, parent: UI });
    const [edge] = graph.edges;
    return parseGraph({
      ...graph,
      nodes: [...graph.nodes, file('shared/ui/Button/index.ts'), file('shared/ui/index.ts')],
      edges: [...graph.edges, { ...edge!, to: 'file:shared/ui/index.ts' }],
      elements: [
        ...graph.elements,
        { ...text!, id: BUTTON, name: 'Button', path: 'shared/ui/Button', files: ['file:shared/ui/Button/index.ts'] },
      ],
      elementLinks: [...graph.elementLinks, { ...graph.elementLinks[0]!, to: BUTTON }],
    });
  };
  const steps = (...list: Operation[]): Operation[] =>
    list.reduce<Operation[]>((all, step) => addOperation(wide(), all, step, LAYERS), []);
  const draw = (...list: Operation[]) => applyOperations(wide(), steps(...list), LAYERS).graph;
  const link = (type: 'add-link' | 'remove-link', from: string, to: string): Operation => ({ type, from, to });
  const NEW: Operation = { type: 'add-module', module: 'pages/new' };

  it('lead to the exact element and to its folder for the rules', () => {
    const graph = draw(
      NEW,
      link('add-link', 'pages/new', 'shared/ui/Text'),
      link('add-link', 'pages/new', 'shared/ui/Button'),
    );
    expect(ends(graph)).toEqual([[PAGE, TEXT], [PAGE, BUTTON], ['slice:pages/new', TEXT], ['slice:pages/new', BUTTON]]);
    const { modules } = diffGraphs(wide(), graph).edges;
    expect(modules).toMatchObject([{ from: 'slice:pages/new', to: UI, status: 'added' }]);
  });

  it('are cut one by one, and the last one takes the link of modules along', () => {
    const one = draw(link('remove-link', 'pages/home', 'shared/ui/Text'));
    expect(ends(one)).toEqual([[PAGE, BUTTON]]);
    expect(one.edges.map((edge) => edge.to)).toEqual(['file:shared/ui/index.ts']);
    const none = draw(
      link('remove-link', 'pages/home', 'shared/ui/Text'),
      link('remove-link', 'pages/home', 'shared/ui/Button'),
    );
    expect([none.edges, none.elementLinks]).toEqual([[], []]);
  });

  it('cancel each other and go together with their folder', () => {
    const cut = link('remove-link', 'pages/home', 'shared/ui/Text');
    expect(steps(cut, link('add-link', 'pages/home', 'shared/ui/Text'))).toEqual([]);
    const folder = link('remove-link', 'pages/home', 'shared/ui');
    expect(steps(cut, folder)).toEqual([folder]);
    const back = link('add-link', 'pages/home', 'shared/ui');
    expect(steps(folder, link('add-link', 'pages/home', 'shared/ui/Text'), back)).toEqual([]);
    const planned = link('add-link', 'pages/new', 'shared/ui/Text');
    expect(steps(NEW, planned, { type: 'remove-module', module: 'shared/ui' })).toEqual([
      NEW,
      { type: 'remove-module', module: 'shared/ui' },
    ]);
    expect(steps(NEW, planned, link('remove-link', 'pages/new', 'shared/ui'))).toEqual([NEW]);
  });

  it.each([
    ['a link that exists', link('add-link', 'pages/home', 'shared/ui/Text')],
    ['an unknown element', link('add-link', 'pages/home', 'shared/ui/None')],
    ['an element of its own', link('add-link', 'shared/ui', 'shared/ui/Text')],
    ['an element as the start', link('add-link', 'shared/ui/Text', 'pages/home')],
  ])('refuse %s', (_, step) => {
    expect(() => steps(step)).toThrow();
  });

  it('stay readable in older drafts, with a folder as the target and a new folder', () => {
    const older: Operation[] = [
      { type: 'add-module', module: 'shared/services' },
      NEW,
      link('add-link', 'pages/new', 'shared/services'),
      link('add-link', 'pages/new', 'shared/ui'),
    ];
    expect(rebaseOperations(wide(), older, LAYERS)).toEqual({ operations: older, dropped: [] });
    expect(ends(draw(...older)).slice(2)).toEqual([['slice:pages/new', UI]]);
  });

  it('are checked like links to their folder', () => {
    const check = createLinkCheck(wide(), {
      layers: LAYERS,
      rules: [{ id: 'none', type: 'layer-access', title: '', severity: 'error', allow: { pages: [], shared: [] } }],
    });
    expect(check('pages/home', 'shared/ui/Text')).toEqual(['none']);
  });

  it('survive a plan and are compared with code', () => {
    const operations = steps(NEW, link('add-link', 'pages/new', 'shared/ui/Text'));
    const plan = toPlan(
      { number: 1, project: 'demo', created: 'now', preset: 'fsd', base: { ref: 'main', commit: 'a' } },
      operations,
    );
    expect(toOperations(plan)).toEqual(operations);
    const compare = (...built: Operation[]) => comparePlan(plan, wide(), draw(NEW, ...built), LAYERS);
    const text = link('add-link', 'pages/new', 'shared/ui/Text');
    const button = link('add-link', 'pages/new', 'shared/ui/Button');
    expect(compare(text)).toMatchObject({ missing: [], different: [], extra: [] });
    expect(compare(button)).toMatchObject({ missing: [text], extra: [button] });
  });
});
