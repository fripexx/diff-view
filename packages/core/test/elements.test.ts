import { describe, expect, it } from 'vitest';
import {
  applyOperations,
  buildGraph,
  diffGraphs,
  elementId,
  parseGraph,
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
      { from: PAGE, to: TEXT, imports: 1, names: [{ name: 'Text', typeOnly: false }], typeOnly: false },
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

  it('describes blocks of a draft, but a README comes first', () => {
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
    expect(about(PAGE)?.text).toBe('З файлу');
    expect(about(UI)).toEqual({ text: 'Деталі екрана', source: 'draft' });
  });
});
