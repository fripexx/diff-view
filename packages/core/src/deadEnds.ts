import { z } from 'zod';
import { sharedLayerOf } from './elements.js';
import { compare } from './order.js';
import { ancestry } from './rollup.js';
import {
  doubtSchema,
  entrySchema,
  usageSchema,
  type Doubt,
  type Graph,
  type GraphNode,
} from './schema.js';

export const deadEndSchema = z.strictObject({
  /** A module or an element of the shared layer. */
  id: z.string(),
  /**
   * `unused`: nobody uses it. `broken`: nobody uses it either, but it uses others, so a chain to
   * the application breaks here. `dead-users`: only other dead ends use it.
   */
  kind: z.enum(['unused', 'broken', 'dead-users']),
  /** False when something that cannot be followed may still use it. */
  isSure: z.boolean(),
  /** Why it is not sure. Empty when the doubt comes from one of `users`. */
  doubts: z.array(z.strictObject({ reason: doubtSchema, path: z.string() })),
  /** Modules and elements that use it. All of them are dead ends too, or files outside of layers. */
  users: z.array(z.string()),
  /** Tests that import it. They are not a use. */
  tests: z.array(z.string()),
});
export type DeadEnd = z.infer<typeof deadEndSchema>;

export const deadEndsSchema = z.strictObject({
  /** Where the application starts. Empty when it is unknown: then nothing else is told. */
  entries: z.array(entrySchema),
  items: z.array(deadEndSchema),
  /** Used, but only for types: nothing of it runs. */
  typesOnly: z.array(z.string()),
  /**
   * Imports that lead nobody knows where: the name is known only at run time, or no file was found.
   * Any dead end may be used by them.
   */
  untraced: usageSchema.shape.untraced,
});
export type DeadEnds = z.infer<typeof deadEndsSchema>;

export const deadEndChangeSchema = z.strictObject({
  /** Id in head; for what is gone, its id in base. */
  id: z.string(),
  /** `resolved` is used again, or removed together with its code. */
  status: z.enum(['new', 'existing', 'resolved']),
  /** Only for `new`: paths of modules, or files of the top layer, that used it and do not now. */
  lostUsers: z.array(z.string()),
});
export type DeadEndChange = z.infer<typeof deadEndChangeSchema>;

interface Link {
  from: string;
  to: string;
  typeOnly: boolean;
  doubt: Doubt | null;
  /** Where the link is written: modules, or files outside of the layers. */
  paths: string[];
}

const START = 'start';

interface Analysis {
  report: DeadEnds;
  /** Links that surely come from the running application, by the id of what they lead to. */
  live: ReadonlyMap<string, readonly Link[]>;
}

/** Follows the links from the start of the application. What they do not reach is a dead end. */
export const findDeadEnds = (graph: Graph): DeadEnds => analyse(graph).report;

function analyse(graph: Graph): Analysis {
  const { usage } = graph;
  const nodes = new Map<string, GraphNode>(graph.nodes.map((node) => [node.id, node]));
  const owners = new Map(
    graph.elements.flatMap(({ id, files }) => files.map((file) => [file, id] as const)),
  );
  const elements = new Set(graph.elements.map((element) => element.id));
  const folders = new Set(graph.elements.map((element) => element.parent));
  const shared = sharedLayerOf(graph);

  const pathOf = (id: string): string => nodes.get(id)?.path ?? id.slice(id.indexOf(':') + 1);
  const entries = usage.entries.filter(
    ({ source, path }) => source !== 'layer' || nodes.has(`layer:${path}`),
  );
  const untraced = [
    ...usage.untraced,
    ...graph.unresolved.flatMap(({ from, specifier, line, reason }) =>
      reason === 'not-found' ? [{ path: pathOf(from), line, text: specifier }] : [],
    ),
  ];
  if (entries.length === 0) {
    return { report: { entries, items: [], typesOnly: [], untraced }, live: new Map() };
  }
  const top = new Set(
    entries.flatMap(({ source, path }) => (source === 'layer' ? [`layer:${path}`] : [])),
  );

  /** A module, an element, the start, or the file itself outside of all layers. */
  const known = new Map<string, string>();
  const unitOf = (id: string): string => {
    if (elements.has(id)) return id;
    let unit = known.get(id);
    if (unit === undefined) {
      const chain = nodes.has(id) ? ancestry(nodes, id) : [];
      const [layer, module] = chain;
      if (layer && top.has(layer.id)) unit = START;
      else unit = owners.get(id) ?? (module && module.kind !== 'file' ? module.id : (layer?.id ?? id));
      known.set(id, unit);
    }
    return unit;
  };
  const isUnit = (id: string): boolean => {
    if (elements.has(id)) return true;
    const node = nodes.get(id);
    if (!node || node.kind === 'file' || node.parent === null || top.has(node.parent)) return false;
    return unitOf(id) === id && !folders.has(id);
  };
  const incoming = new Map<string, Map<string, Link>>();
  const outgoing = new Map<string, Link[]>();
  const add = ({ path, ...link }: Omit<Link, 'paths'> & { path: string }): void => {
    const [from, to] = [unitOf(link.from), unitOf(link.to)];
    if (from === to || to === START) return;
    const links = incoming.get(to) ?? new Map<string, Link>();
    incoming.set(to, links);
    const key = `${from}\n${link.doubt}`;
    const same = links.get(key);
    if (same) {
      same.typeOnly &&= link.typeOnly;
      if (!same.paths.includes(path)) same.paths.push(path);
      return;
    }
    const own = { ...link, from, to, paths: [path] };
    links.set(key, own);
    outgoing.set(from, [...(outgoing.get(from) ?? []), own]);
  };
  const isShared = (id: string): boolean =>
    shared !== null && nodes.has(id) && ancestry(nodes, id)[0]?.id === shared;
  for (const { from, to, typeOnly } of graph.edges) {
    // Files of the shared layer have links that lead to the exact element, see below.
    if (nodes.get(to)?.kind === 'file' && isShared(to)) continue;
    if (nodes.has(from) && nodes.has(to)) {
      add({ from, to, typeOnly, doubt: null, path: pathOf(from) });
    }
  }
  for (const { from, to, typeOnly } of graph.elementLinks) {
    add({ from, to, typeOnly, doubt: null, path: pathOf(from) });
  }
  const outside = new Map(usage.outside.map((file) => [file.id, file.kind]));
  const tests = new Map<string, Set<string>>();
  for (const { from, to, typeOnly, doubt } of usage.links) {
    if (!elements.has(to) && !nodes.has(to)) continue;
    if (outside.get(from) === 'test') {
      if (doubt !== null) continue;
      const unit = unitOf(to);
      tests.set(unit, (tests.get(unit) ?? new Set()).add(pathOf(from)));
    } else if (outside.has(from) || nodes.has(from)) {
      add({ from, to, typeOnly, doubt, path: pathOf(from) });
    }
  }

  const walk = (starts: Iterable<string>, isOpen: (link: Link) => boolean): Set<string> => {
    const reached = new Set(starts);
    for (const id of reached) {
      for (const link of outgoing.get(id) ?? []) if (isOpen(link)) reached.add(link.to);
    }
    return reached;
  };
  const sure = walk([START, ...usage.starts.map(unitOf)], (link) => link.doubt === null);
  // Nobody knows whether files outside of the layers take part in the application.
  const loose = new Set(
    usage.outside.flatMap(({ id, kind }) => (kind === 'code' && !sure.has(id) ? [id] : [])),
  );
  const possible = walk([...sure, ...loose], () => true);

  const items: DeadEnd[] = [];
  const typesOnly: string[] = [];
  const live = new Map<string, Link[]>();
  const units = [...graph.nodes, ...graph.elements].map((item) => item.id).filter(isUnit);
  for (const id of units.sort(compare)) {
    const links = [...(incoming.get(id)?.values() ?? [])];
    if (sure.has(id)) {
      const own = links.filter((link) => link.doubt === null && sure.has(link.from));
      live.set(id, own);
      if (own.length > 0 && own.every((link) => link.typeOnly)) typesOnly.push(id);
      continue;
    }
    // A folder of the shared layer is not a user: only its index file is meant.
    const users = links.filter((link) => link.doubt === null && isUnit(link.from));
    const doubts = links.flatMap((link): DeadEnd['doubts'] => {
      if (!possible.has(link.from) || (isUnit(link.from) && link.doubt === null)) return [];
      const reason = link.doubt ?? (loose.has(link.from) ? 'outside' : null);
      return reason === null ? [] : link.paths.map((path) => ({ reason, path }));
    });
    const breaksChain =
      !elements.has(id) && !isShared(id) && (outgoing.get(id) ?? []).some((link) => !link.doubt);
    items.push({
      id,
      kind: users.length > 0 ? 'dead-users' : breaksChain ? 'broken' : 'unused',
      isSure: !possible.has(id),
      doubts: doubts.sort((a, b) => compare(a.path, b.path)),
      users: [...new Set(users.map((link) => link.from))].sort(compare),
      tests: [...(tests.get(id) ?? [])].sort(compare),
    });
  }
  return { report: { entries, items, typesOnly, untraced }, live };
}

/** Dead ends of head, and which of them are new. `toHead` turns ids of base into ids of head. */
export function compareDeadEnds(
  baseGraph: Graph,
  headGraph: Graph,
  toHead: (id: string) => string,
): { deadEnds: DeadEnds; deadEndChanges: DeadEndChange[] } {
  const { report: base, live } = analyse(baseGraph);
  const { report: head } = analyse(headGraph);
  // Without a start on one of the sides there is nothing to compare.
  const isComparable = base.entries.length > 0 && head.entries.length > 0;
  const before = new Set(isComparable ? base.items.map((item) => toHead(item.id)) : []);
  const now = new Set(head.items.map((item) => item.id));
  const usersBefore = new Map([...live].map(([id, links]) => [toHead(id), links]));
  const lostUsersOf = ({ id, users }: DeadEnd): string[] => {
    const lost = (usersBefore.get(id) ?? []).filter((link) => !users.includes(toHead(link.from)));
    const paths = lost.flatMap((link) =>
      link.from === START ? link.paths : [link.from.slice(link.from.indexOf(':') + 1)],
    );
    return [...new Set(paths)].sort(compare);
  };
  const deadEndChanges = [
    ...head.items.map((item): DeadEndChange => {
      const isNew = isComparable && !before.has(item.id);
      return {
        id: item.id,
        status: isNew ? 'new' : 'existing',
        lostUsers: isNew ? lostUsersOf(item) : [],
      };
    }),
    ...[...before]
      .filter((id) => !now.has(id))
      .map((id): DeadEndChange => ({ id, status: 'resolved', lostUsers: [] })),
  ].sort((a, b) => compare(a.id, b.id));
  return { deadEnds: head, deadEndChanges };
}
