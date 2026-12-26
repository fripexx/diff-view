import { describe, expect, it } from 'vitest';
import { checkGraph, findCycles, type Graph, type Rule } from '../src/index.js';
import { graphOf } from './draft.js';

type Checked = Pick<Graph, 'nodes' | 'edges'>;

const common = { title: '', severity: 'error' as const };
const pathOf = (id: string): string => id.replace(/^\w+:/, '');
const broken = (graph: Checked, ...rules: Rule[]): string[] =>
  checkGraph(graph, rules).violations.map((item) =>
    item.type === 'import'
      ? `${item.rule}: ${pathOf(item.from)} -> ${pathOf(item.to)}`
      : `${item.rule}: ${item.path.map(pathOf).join(' -> ')}`,
  );

/** Not FSD on purpose: hexagonal architecture, described by data alone. */
const hexagonal: Rule[] = [
  {
    ...common,
    id: 'inwards',
    type: 'layer-access',
    allow: { domain: [], application: ['domain'], adapters: ['application', 'domain'] },
  },
  { ...common, id: 'adapters-apart', type: 'isolated-modules', layers: ['adapters'] },
  {
    ...common,
    id: 'ports-only',
    type: 'public-api',
    layers: ['application'],
    entry: 'port',
    depth: 'any',
  },
];

describe('a style that is not FSD', () => {
  it('accepts a graph that follows its rules', () => {
    const graph = graphOf({
      'adapters/http/server.ts': { imports: ['application/orders/port.ts'] },
      'adapters/db/orders.ts': { imports: ['application/orders/port.ts', 'domain/order/order.ts'] },
      'application/orders/port.ts': { imports: ['application/orders/place.ts'] },
      'application/orders/place.ts': { imports: ['domain/order/order.ts'] },
      'domain/order/order.ts': '',
    });
    expect(broken(graph, ...hexagonal)).toEqual([]);
  });

  it('catches every broken rule', () => {
    const graph = graphOf({
      'adapters/http/server.ts': {
        imports: ['application/orders/place.ts', 'adapters/db/orders.ts'],
      },
      'adapters/db/orders.ts': '',
      'application/orders/place.ts': '',
      'domain/order/order.ts': { imports: ['type:adapters/db/orders.ts'] },
    });
    expect(broken(graph, ...hexagonal)).toEqual([
      'inwards: domain/order/order.ts -> adapters/db/orders.ts',
      'adapters-apart: adapters/http/server.ts -> adapters/db/orders.ts',
      'ports-only: adapters/http/server.ts -> application/orders/place.ts',
    ]);
  });

  it('checks a draft that has containers and no files', () => {
    const container = (kind: 'layer' | 'slice', path: string, parent: string | null) => ({
      id: `${kind}:${path}`,
      kind,
      path,
      parent,
      name: path.split('/').at(-1) ?? path,
      loc: 0,
      files: 0,
      internalImports: 0,
      tests: { files: 0, loc: 0 },
    });
    const edge = (from: string, to: string) => ({
      from,
      to,
      imports: 1,
      typeImports: 0,
      dynamicImports: 0,
      typeOnly: false,
      loading: 'static' as const,
    });
    const draft: Checked = {
      nodes: [
        container('layer', 'domain', null),
        container('slice', 'domain/order', 'layer:domain'),
        container('layer', 'adapters', null),
        container('slice', 'adapters/db', 'layer:adapters'),
        container('slice', 'adapters/http', 'layer:adapters'),
      ],
      edges: [
        edge('slice:domain/order', 'slice:adapters/db'),
        edge('slice:adapters/http', 'slice:adapters/db'),
      ],
    };
    expect(broken(draft, ...hexagonal)).toEqual([
      'inwards: domain/order -> adapters/db',
      'adapters-apart: adapters/http -> adapters/db',
    ]);
  });
});

describe('exceptions and severities', () => {
  const rule: Rule = { ...common, id: 'apart', type: 'isolated-modules', layers: ['a'] };
  const graph = graphOf({
    'a/x/ui/f': { imports: ['a/y/f'] },
    'a/xx/f': { imports: ['a/y/f'] },
    'a/y/f': '',
  });

  it('accepts a violation with a reason, and only inside the given folder', () => {
    const exceptions = [{ rule: 'apart', from: 'a/x', reason: 'ok' }];
    const { violations, unusedExceptions } = checkGraph(graph, [rule], exceptions);
    expect(violations.map((item) => item.exception)).toEqual(['ok', undefined]);
    expect(unusedExceptions).toEqual([]);
  });

  it('reports exceptions that match nothing', () => {
    const unused = { rule: 'apart', from: 'a/x', to: 'a/z', reason: 'old' };
    expect(checkGraph(graph, [rule], [unused]).unusedExceptions).toEqual([unused]);
  });

  it('skips rules that are off', () => {
    expect(checkGraph(graph, [{ ...rule, severity: 'off' }]).violations).toEqual([]);
  });
});

describe('cycles', () => {
  const files: Rule = { ...common, id: 'files', type: 'file-cycles', ignoreTypeOnly: true };
  const modules: Rule = { ...common, id: 'modules', type: 'module-cycles', layers: ['a', 'b'] };

  it('separates cycles of files from cycles of modules', () => {
    const graph = graphOf({
      // These slices depend on each other through different files.
      'a/x/1': { imports: ['a/y/1'] },
      'a/x/2': '',
      'a/y/1': '',
      'a/y/2': { imports: ['a/x/2'] },
      'c/x/1': { imports: ['c/y/1'] },
      'c/y/1': { imports: ['c/x/1'] },
    });
    expect(broken(graph, files, modules)).toEqual(['files: c/x/1 -> c/y/1', 'modules: a/x -> a/y']);
  });

  it('ignores file cycles made of types', () => {
    const graph = graphOf({
      'a/x/1': { imports: ['a/x/2'] },
      'a/x/2': { imports: ['type:a/x/1'] },
    });
    expect(broken(graph, files)).toEqual([]);
  });

  it('needs an exception for every member', () => {
    const graph = graphOf({ 'a/x/1': { imports: ['a/y/1'] }, 'a/y/1': { imports: ['a/x/1'] } });
    const exception = { rule: 'files', from: 'a/x', reason: 'ok' };
    const accepted = (item: typeof exception & { to?: string }) =>
      checkGraph(graph, [files], [item]).violations[0]?.exception;
    expect(accepted(exception)).toBeUndefined();
    expect(accepted({ ...exception, to: 'a/y' })).toBe('ok');
  });

  it('finds groups, self-imports and the shortest loop', () => {
    const edges = (...pairs: [string, string][]) => pairs.map(([from, to]) => ({ from, to }));
    expect(
      findCycles(edges(['a', 'b'], ['b', 'c'], ['c', 'a'], ['b', 'a'], ['c', 'd'], ['e', 'e'])),
    ).toEqual([
      { members: ['a', 'b', 'c'], path: ['a', 'b'] },
      { members: ['e'], path: ['e'] },
    ]);
    expect(findCycles(edges(['a', 'b'], ['b', 'c'], ['a', 'c']))).toEqual([]);
  });

  it('survives very long chains', () => {
    const chain = Array.from({ length: 50_000 }, (_, i) => ({ from: `${i}`, to: `${i + 1}` }));
    expect(findCycles(chain)).toEqual([]);
    const loop = findCycles([...chain, { from: '50000', to: '0' }]);
    expect(loop[0]?.members).toHaveLength(50_001);
  });
});
