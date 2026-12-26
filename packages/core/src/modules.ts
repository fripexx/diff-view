import { ancestry, representative } from './rollup.js';
import type { Edge, Graph, GraphNode } from './schema.js';

export interface LayerInfo {
  name: string;
  sliced: boolean;
}

/** Separates two names in a key, because paths may hold anything else. */
export const linkKey = (from: string, to: string): string => `${from}\n${to}`;

export interface ModuleLink {
  from: string;
  to: string;
  imports: number;
}

/**
 * Modules of a graph under the names that people use: `features/share`, `shared/ui`. The top
 * layer without slices is one module, `app`. Names do not depend on the source folder, so a plan
 * can be compared with any version of the project.
 */
export function indexModules(graph: Pick<Graph, 'nodes' | 'edges' | 'project'>, layers: readonly LayerInfo[]) {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const root = graph.project.sourceRoot;
  const prefix = root === null || root === '.' ? '' : `${root}/`;
  const top = layers[0]?.sliced === false ? layers[0].name : null;
  const names = new Map<string, string | null>();

  /** Null outside of all layers. */
  const nameOf = (id: string): string | null => {
    if (!nodes.has(id)) return null;
    let name = names.get(id);
    if (name === undefined) {
      const layer = ancestry(nodes, id)[0];
      if (layer?.kind !== 'layer') name = null;
      else if (layer.name === top) name = top;
      else name = nodes.get(representative(nodes, id, 'module'))?.path.slice(prefix.length) ?? null;
      names.set(id, name);
    }
    return name;
  };

  const modules = new Map<string, GraphNode>();
  for (const node of graph.nodes) {
    if (node.kind === 'file') continue;
    const name = nameOf(node.id);
    if (name === null || modules.has(name)) continue;
    const isModule = node.kind === 'layer' ? node.name === top : true;
    if (isModule && node.path === `${prefix}${name}`) modules.set(name, node);
  }

  const links = new Map<string, ModuleLink>();
  for (const { from, to, imports } of graph.edges) {
    const [source, target] = [nameOf(from), nameOf(to)];
    if (source === null || target === null || source === target) continue;
    const key = linkKey(source, target);
    links.set(key, {
      from: source,
      to: target,
      imports: imports + (links.get(key)?.imports ?? 0),
    });
  }

  return {
    prefix,
    nodes,
    nameOf,
    modules: modules as ReadonlyMap<string, GraphNode>,
    links: links as ReadonlyMap<string, ModuleLink>,
    edgeName: ({ from, to }: Pick<Edge, 'from' | 'to'>): string =>
      linkKey(nameOf(from) ?? '', nameOf(to) ?? ''),
  };
}
export type ModuleIndex = ReturnType<typeof indexModules>;
