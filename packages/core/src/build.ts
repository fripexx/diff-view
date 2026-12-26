import { compare } from './order.js';
import { ancestry, rollUp, toEdges, type FileImport } from './rollup.js';
import {
  GRAPH_VERSION,
  parseGraph,
  type ContainerNode,
  type ElementLink,
  type FileNode,
  type Graph,
  type GraphNode,
  type SharedElement,
  type Usage,
} from './schema.js';

export interface TestFile {
  path: string;
  loc: number;
  /** Closest container, or null when the file is outside of all of them. */
  parent: string | null;
}

export interface GraphInput extends Pick<
  Graph,
  'project' | 'externals' | 'unresolved' | 'skippedImports' | 'excluded' | 'warnings'
> {
  containers: Pick<ContainerNode, 'id' | 'kind' | 'name' | 'parent' | 'path' | 'description'>[];
  files: FileNode[];
  imports: FileImport[];
  tests: TestFile[];
  elements?: SharedElement[];
  elementLinks?: ElementLink[];
  usage?: Usage;
}

/** Assembles a graph: totals of containers, aggregated edges, roll-ups, stable order. */
export function buildGraph(input: GraphInput): Graph {
  const containers = input.containers.map(
    (container): ContainerNode => ({
      ...container,
      loc: 0,
      files: 0,
      internalImports: 0,
      tests: { files: 0, loc: 0 },
    }),
  );
  const sorted = [...containers, ...input.files].sort(
    (a, b) => compare(a.path, b.path) || compare(a.kind, b.kind),
  );
  const nodes = new Map<string, GraphNode>(sorted.map((node) => [node.id, node]));
  const containersOf = (id: string | null): ContainerNode[] =>
    id === null ? [] : ancestry(nodes, id).filter((node) => node.kind !== 'file');

  for (const file of input.files) {
    for (const container of containersOf(file.parent)) {
      container.files += 1;
      container.loc += file.loc;
    }
  }
  for (const test of input.tests) {
    for (const container of containersOf(test.parent)) {
      container.tests.files += 1;
      container.tests.loc += test.loc;
    }
  }

  const edges = toEdges(input.imports);
  for (const edge of edges) {
    const targets = new Set(containersOf(edge.to));
    for (const container of containersOf(edge.from)) {
      if (targets.has(container)) container.internalImports += edge.imports;
    }
  }

  const graph: Graph = {
    version: GRAPH_VERSION,
    project: input.project,
    nodes: sorted,
    edges,
    rollups: {
      modules: rollUp(nodes, edges, 'module'),
      layers: rollUp(nodes, edges, 'layer'),
    },
    elements: input.elements ?? [],
    elementLinks: input.elementLinks ?? [],
    usage: input.usage ?? { entries: [], starts: [], outside: [], links: [], untraced: [] },
    externals: input.externals,
    unresolved: input.unresolved,
    skippedImports: input.skippedImports,
    excluded: input.excluded,
    tests: {
      files: input.tests.length,
      loc: input.tests.reduce((sum, test) => sum + test.loc, 0),
      paths: input.tests.map((test) => test.path).sort(compare),
    },
    warnings: input.warnings,
  };
  return parseGraph(graph);
}
