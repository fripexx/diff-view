import { describe, expect, it } from 'vitest';
import { buildGraph, parseGraph, type FileNode, type GraphInput } from '../src/index.js';

const file = (path: string, parent: string | null, loc = 1): FileNode => ({
  id: `file:${path}`,
  kind: 'file',
  name: path,
  parent,
  path,
  loc,
  hash: path,
});

const input = (): GraphInput => ({
  project: { name: 'demo', preset: 'none', sourceRoot: null },
  containers: [
    { id: 'layer:top', kind: 'layer', name: 'top', parent: null, path: 'top' },
    { id: 'slice:top/a', kind: 'slice', name: 'a', parent: 'layer:top', path: 'top/a' },
  ],
  files: [file('top/a/x', 'slice:top/a', 3), file('top/y', 'layer:top', 4), file('z', null, 5)],
  imports: [
    { from: 'file:top/a/x', to: 'file:top/y', typeOnly: true, dynamic: false },
    { from: 'file:top/a/x', to: 'file:top/y', typeOnly: false, dynamic: true },
    { from: 'file:z', to: 'file:top/a/x', typeOnly: true, dynamic: false },
  ],
  tests: [{ path: 'top/a/x.test', loc: 7, parent: 'slice:top/a' }],
  externals: [],
  unresolved: [],
  skippedImports: [],
  excluded: [],
  warnings: [],
});

describe('buildGraph', () => {
  it('aggregates edges and totals', () => {
    const graph = buildGraph(input());
    expect(graph.edges).toMatchObject([
      { from: 'file:top/a/x', imports: 2, typeImports: 1, typeOnly: false, loading: 'mixed' },
      { from: 'file:z', imports: 1, typeOnly: true, loading: 'static' },
    ]);
    expect(graph.nodes.find((node) => node.id === 'layer:top')).toMatchObject({
      files: 2,
      loc: 7,
      internalImports: 2,
      tests: { files: 1, loc: 7 },
    });
    // A file directly in a layer is represented by the layer, a file outside of all by itself.
    expect(graph.rollups.modules.map(({ from, to }) => [from, to])).toEqual([
      ['file:z', 'slice:top/a'],
      ['slice:top/a', 'layer:top'],
    ]);
    expect(graph.rollups.layers.map(({ from, to }) => [from, to])).toEqual([
      ['file:z', 'layer:top'],
    ]);
  });

  it('survives a round trip through JSON', () => {
    const graph = buildGraph(input());
    expect(parseGraph(JSON.parse(JSON.stringify(graph)))).toEqual(graph);
  });
});

describe('parseGraph', () => {
  it('rejects another version and unknown fields', () => {
    const graph = buildGraph(input());
    expect(() => parseGraph({ ...graph, version: 1 })).toThrow();
    expect(() => parseGraph({ ...graph, extra: true })).toThrow();
  });

  it('rejects broken references', () => {
    const graph = buildGraph(input());
    const [edge] = graph.edges;
    expect(() => parseGraph({ ...graph, edges: [{ ...edge, to: 'file:gone' }] })).toThrow(
      /missing node/,
    );
    expect(() => parseGraph({ ...graph, nodes: graph.nodes.slice(1) })).toThrow(/bad parent/);
  });

  it('accepts movedFrom, which later stages will fill', () => {
    const graph = buildGraph(input());
    const nodes = graph.nodes.map((node) => ({ ...node, movedFrom: 'file:old' }));
    expect(parseGraph({ ...graph, nodes }).nodes[0]?.movedFrom).toBe('file:old');
  });
});
