import { z } from 'zod';
import { findCycles } from './cycles.js';
import { ancestry, representative, rollUp } from './rollup.js';
import type { Edge, Graph, GraphNode } from './schema.js';

export const severitySchema = z.enum(['error', 'warn', 'off']);
export type Severity = z.infer<typeof severitySchema>;

/** Lets module B import `<folder>/B` of module A, although they are on the same layer. */
export interface CrossImports {
  folder: string;
  layers: string[];
}

interface RuleBase {
  id: string;
  /** Shown to people. */
  title: string;
  severity: Severity;
}

/** Architecture rules as data. The engine knows layers and modules, but no concrete style. */
export type Rule =
  /** Which other layers a layer may import. Layers that are not listed are not checked. */
  | (RuleBase & { type: 'layer-access'; allow: Record<string, string[]> })
  /** Modules of one layer must not import each other. */
  | (RuleBase & { type: 'isolated-modules'; layers: string[]; crossImports?: CrossImports })
  /** A module is imported only through its entry file: in its root, or in any of its folders. */
  | (RuleBase & {
      type: 'public-api';
      layers: string[];
      entry: string;
      depth: 'root' | 'any';
      crossImports?: CrossImports;
    })
  | (RuleBase & { type: 'module-cycles'; layers: string[] })
  | (RuleBase & { type: 'file-cycles'; ignoreTypeOnly: boolean });

export const exceptionSchema = z.strictObject({
  rule: z.string(),
  /** Paths of files or folders. A folder covers everything inside. */
  from: z.string().optional(),
  to: z.string().optional(),
  reason: z.string(),
});
export type RuleException = z.infer<typeof exceptionSchema>;

const violationBase = {
  rule: z.string(),
  severity: z.enum(['error', 'warn']),
  /** The reason, when the config accepts this violation. */
  exception: z.string().optional(),
};

export const violationSchema = z.discriminatedUnion('type', [
  z.strictObject({
    ...violationBase,
    type: z.literal('import'),
    from: z.string(),
    to: z.string(),
    imports: z.int().positive(),
    typeOnly: z.boolean(),
  }),
  z.strictObject({
    ...violationBase,
    type: z.literal('cycle'),
    members: z.array(z.string()).min(1),
    path: z.array(z.string()).min(1),
  }),
]);
export type Violation = z.infer<typeof violationSchema>;

export interface CheckResult {
  violations: Violation[];
  /** Exceptions that match nothing and can be deleted. */
  unusedExceptions: RuleException[];
}

const withoutExtension = (name: string): string => name.replace(/\.[^.]+$/, '');

const covers = (path: string, node: GraphNode): boolean =>
  node.path === path || node.path.startsWith(`${path}/`);

interface Place {
  node: GraphNode;
  /** Null outside of all layers. */
  layer: string | null;
  /** Null for files that are directly in a layer or outside of all layers. */
  module: GraphNode | null;
}

/** Checks a graph. Edges may also link containers, as in a draft that has no files yet. */
export function checkGraph(
  graph: Pick<Graph, 'nodes' | 'edges'>,
  rules: readonly Rule[],
  exceptions: readonly RuleException[] = [],
): CheckResult {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const places = new Map<string, Place>();
  const placeOf = (id: string): Place => {
    let place = places.get(id);
    if (!place) {
      const chain = ancestry(nodes, id);
      const node = chain.at(-1)!;
      const [outermost, second] = chain;
      place = {
        node,
        layer: outermost?.kind === 'layer' ? outermost.name : null,
        module: second && second.kind !== 'file' ? second : null,
      };
      places.set(id, place);
    }
    return place;
  };

  const isCrossImport = (from: Place, to: Place, allowed: CrossImports | undefined): boolean => {
    if (!allowed || !from.module || !to.module || from.layer !== to.layer) return false;
    return (
      allowed.layers.includes(to.layer ?? '') &&
      to.node.kind === 'file' &&
      withoutExtension(to.node.path) === `${to.module.path}/${allowed.folder}/${from.module.name}`
    );
  };

  const breaks = (
    rule: Extract<Rule, { type: 'layer-access' | 'isolated-modules' | 'public-api' }>,
    from: Place,
    to: Place,
  ): boolean => {
    if (rule.type === 'layer-access') {
      if (from.layer === null || to.layer === null || from.layer === to.layer) return false;
      const allowed = rule.allow[from.layer];
      return allowed !== undefined && !allowed.includes(to.layer);
    }
    if (to.layer === null || !rule.layers.includes(to.layer)) return false;
    if (!to.module || from.module === to.module) return false;
    if (isCrossImport(from, to, rule.crossImports)) return false;
    if (rule.type === 'isolated-modules') return from.layer === to.layer && from.module !== null;

    if (to.node.kind !== 'file') return false;
    const inside = to.node.path.slice(to.module.path.length + 1).split('/');
    const isEntry = inside.at(-1)?.split('.')[0] === rule.entry;
    return !isEntry || (rule.depth === 'root' && inside.length > 1);
  };

  const used = new Set<RuleException>();
  const accept = (violation: Violation, matches: (item: RuleException) => boolean): Violation => {
    const exception = exceptions.find((item) => item.rule === violation.rule && matches(item));
    if (!exception) return violation;
    used.add(exception);
    return { ...violation, exception: exception.reason };
  };

  const violations: Violation[] = [];
  const addCycles = (rule: Rule, edges: Edge[]): void => {
    if (rule.severity === 'off') return;
    for (const { members, path } of findCycles(edges)) {
      violations.push(
        accept(
          { type: 'cycle', rule: rule.id, severity: rule.severity, members, path },
          // Every member has to be covered, so a cycle that grows is reported again.
          ({ from, to }) =>
            members.every((id) =>
              [from, to].some((path) => path !== undefined && covers(path, placeOf(id).node)),
            ),
        ),
      );
    }
  };

  for (const rule of rules) {
    if (rule.severity === 'off') continue;
    if (rule.type === 'module-cycles') {
      const inLayers = (id: string): boolean => {
        const { layer, module } = placeOf(id);
        return module !== null && layer !== null && rule.layers.includes(layer);
      };
      const edges = rollUp(nodes, graph.edges, 'module');
      addCycles(
        rule,
        edges.filter((edge) => inLayers(edge.from) && inLayers(edge.to)),
      );
    } else if (rule.type === 'file-cycles') {
      addCycles(
        rule,
        graph.edges.filter(
          (edge) =>
            !(rule.ignoreTypeOnly && edge.typeOnly) &&
            placeOf(edge.from).node.kind === 'file' &&
            placeOf(edge.to).node.kind === 'file',
        ),
      );
    } else {
      for (const edge of graph.edges) {
        const from = placeOf(edge.from);
        const to = placeOf(edge.to);
        if (!breaks(rule, from, to)) continue;
        violations.push(
          accept(
            {
              type: 'import',
              rule: rule.id,
              severity: rule.severity,
              from: edge.from,
              to: edge.to,
              imports: edge.imports,
              typeOnly: edge.typeOnly,
            },
            (item) =>
              (item.from === undefined || covers(item.from, from.node)) &&
              (item.to === undefined || covers(item.to, to.node)),
          ),
        );
      }
    }
  }
  return { violations, unusedExceptions: exceptions.filter((item) => !used.has(item)) };
}

/** Modules of both ends of an import, for grouping and for messages. */
export function modulesOf(
  graph: Pick<Graph, 'nodes'>,
  violation: Extract<Violation, { type: 'import' }>,
): { from: string; to: string } {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  return {
    from: representative(nodes, violation.from, 'module'),
    to: representative(nodes, violation.to, 'module'),
  };
}
