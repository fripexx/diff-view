import { compare } from './order.js';
import type { Edge, GraphNode } from './schema.js';

export interface FileImport {
  from: string;
  to: string;
  typeOnly: boolean;
  dynamic: boolean;
}

export type RollupLevel = 'layer' | 'module' | 'segment';

/** The node itself and its containers, outermost first. */
export function ancestry(nodes: ReadonlyMap<string, GraphNode>, id: string): GraphNode[] {
  const chain: GraphNode[] = [];
  let current: string | null = id;
  while (current !== null) {
    const node = nodes.get(current);
    if (!node) throw new Error(`Unknown node: ${current}`);
    if (chain.includes(node)) throw new Error(`Cycle in parents: ${current}`);
    chain.unshift(node);
    current = node.parent;
  }
  return chain;
}

/**
 * The node that stands for `id` at a level. A module is the container directly below the
 * outermost one: a slice, or a segment where a layer has no slices. A file that has no such
 * container is represented by the closest thing above it, at worst by itself. At the segment
 * level that closest container is always the answer.
 */
export function representative(
  nodes: ReadonlyMap<string, GraphNode>,
  id: string,
  level: RollupLevel,
): string {
  const chain = ancestry(nodes, id);
  if (level === 'segment') return chain.findLast((node) => node.kind !== 'file')?.id ?? id;
  const [outermost, second] = chain;
  if (level === 'module' && second && second.kind !== 'file') return second.id;
  return outermost?.id ?? id;
}

function mergeEdges(edges: Iterable<Omit<Edge, 'typeOnly' | 'loading'>>): Edge[] {
  const merged = new Map<string, Edge>();
  for (const edge of edges) {
    const key = `${edge.from}\n${edge.to}`;
    const previous = merged.get(key);
    const imports = edge.imports + (previous?.imports ?? 0);
    const typeImports = edge.typeImports + (previous?.typeImports ?? 0);
    const dynamicImports = edge.dynamicImports + (previous?.dynamicImports ?? 0);
    const loading =
      dynamicImports === 0 ? 'static' : dynamicImports === imports ? 'dynamic' : 'mixed';
    merged.set(key, {
      from: edge.from,
      to: edge.to,
      imports,
      typeImports,
      dynamicImports,
      typeOnly: typeImports === imports,
      loading,
    });
  }
  return [...merged.values()].sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to));
}

export function toEdges(imports: Iterable<FileImport>): Edge[] {
  return mergeEdges(
    Array.from(imports, ({ from, to, typeOnly, dynamic }) => ({
      from,
      to,
      imports: 1,
      typeImports: typeOnly ? 1 : 0,
      dynamicImports: dynamic ? 1 : 0,
    })),
  );
}

/** Lifts file edges to a level. Edges that stay inside one node disappear. */
export function rollUp(
  nodes: ReadonlyMap<string, GraphNode>,
  edges: Iterable<Edge>,
  level: RollupLevel,
): Edge[] {
  const lifted = Array.from(edges, (edge) => ({
    ...edge,
    from: representative(nodes, edge.from, level),
    to: representative(nodes, edge.to, level),
  }));
  return mergeEdges(lifted.filter((edge) => edge.from !== edge.to));
}
