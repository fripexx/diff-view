import { z } from 'zod';
import { linkKey, type ModuleIndex } from './modules.js';
import { compare } from './order.js';
import { ancestry } from './rollup.js';
import {
  descriptionSchema,
  elementLinkSchema,
  elementSchema,
  type Graph,
  type GraphNode,
  type SharedElement,
} from './schema.js';

export const elementLinkChangeSchema = z.strictObject({
  /** Ids in head; for what is gone, its id in base. */
  from: z.string(),
  to: z.string(),
  status: z.enum(['added', 'removed']),
  /** The link as it is, or as it was before it was removed. */
  link: elementLinkSchema,
});
export type ElementLinkChange = z.infer<typeof elementLinkChangeSchema>;

export const elementUseChangeSchema = z.strictObject({
  /** A file; in head, or in base when the use is gone. */
  from: z.string(),
  to: z.string(),
  status: z.enum(['added', 'removed']),
  imports: z.int().positive(),
});
export type ElementUseChange = z.infer<typeof elementUseChangeSchema>;

export const elementChangeSchema = z.strictObject({
  /** Id in head; for a removed element, its id in base. */
  id: z.string(),
  status: z.enum(['added', 'removed', 'changed', 'moved']),
  /** As it is in base, with ids of base. */
  before: elementSchema.nullable(),
  after: elementSchema.nullable(),
});
export type ElementChange = z.infer<typeof elementChangeSchema>;

export const descriptionChangeSchema = z.strictObject({
  /** A module or an element that both versions have. */
  id: z.string(),
  before: descriptionSchema.nullable(),
  after: descriptionSchema.nullable(),
});
export type DescriptionChange = z.infer<typeof descriptionChangeSchema>;

interface Move {
  from: string;
  to: string;
}

/** Ids of base elements in terms of head: an element moves when most of its files do. */
function elementMoves(base: Graph, head: Graph, moves: readonly Move[]): Map<string, string> {
  const targets = new Map(moves.map((move) => [move.from, move.to]));
  const known = new Set(base.elements.map((element) => element.id));
  const owners = new Map(
    head.elements
      .filter((element) => !known.has(element.id))
      .flatMap((element) => element.files.map((file) => [file, element.id] as const)),
  );
  const present = new Set(head.elements.map((element) => element.id));
  const result = new Map<string, string>();
  const taken = new Set<string>();
  for (const { id, files } of base.elements) {
    if (present.has(id)) continue;
    const arrived = new Map<string, number>();
    for (const file of files) {
      const owner = owners.get(targets.get(file) ?? '');
      if (owner !== undefined) arrived.set(owner, (arrived.get(owner) ?? 0) + 1);
    }
    const [best] = [...arrived].sort((a, b) => b[1] - a[1] || compare(a[0], b[0]));
    if (!best || taken.has(best[0]) || best[1] / files.length <= 0.5) continue;
    result.set(id, best[0]);
    taken.add(best[0]);
  }
  return result;
}

/** The files inside with their content, no matter where the element is. */
const contentOf = (graph: Graph, element: SharedElement): string => {
  const folder = element.kind === 'folder' ? element.path : element.path.replace(/[^/]+$/, '');
  const files = new Set(element.files);
  return graph.nodes
    .flatMap((node) =>
      node.kind === 'file' && files.has(node.id)
        ? [`${node.path.slice(folder.length)} ${node.hash}`]
        : [],
    )
    .sort(compare)
    .join('\n');
};

function diffOwnElements(
  base: Graph,
  head: Graph,
  toHead: (id: string) => string,
): ElementChange[] {
  const before = new Map(base.elements.map((element) => [toHead(element.id), element]));
  const changes = head.elements.flatMap((after): ElementChange[] => {
    const old = before.get(after.id);
    before.delete(after.id);
    const common = { id: after.id, after };
    if (!old) return [{ ...common, status: 'added', before: null }];
    if (old.id !== after.id) return [{ ...common, status: 'moved', before: old }];
    const isSame = contentOf(base, old) === contentOf(head, after);
    return isSame ? [] : [{ ...common, status: 'changed', before: old }];
  });
  const removed = [...before.values()].map(
    (old): ElementChange => ({ id: old.id, status: 'removed', before: old, after: null }),
  );
  return [...changes, ...removed].sort((a, b) => compare(a.id, b.id));
}

/** What has changed in the elements and in the descriptions. */
export function diffElements(
  base: Graph,
  head: Graph,
  moves: readonly Move[],
): {
  elements: ElementChange[];
  elementLinks: ElementLinkChange[];
  elementUses: ElementUseChange[];
  descriptions: DescriptionChange[];
  /** Ids of base in terms of head, elements included. */
  toHeadElement: (id: string) => string;
} {
  const targets = new Map([
    ...moves.map((move) => [move.from, move.to] as const),
    ...elementMoves(base, head, moves),
  ]);
  const toHead = (id: string): string => targets.get(id) ?? id;

  const before = new Map(
    base.elementLinks.map((link) => {
      const [from, to] = [toHead(link.from), toHead(link.to)];
      return [linkKey(from, to), { ...link, from, to }];
    }),
  );
  const now = new Set(head.elementLinks.map((link) => linkKey(link.from, link.to)));
  const elementLinks: ElementLinkChange[] = [
    ...head.elementLinks
      .filter((link) => !before.has(linkKey(link.from, link.to)))
      .map((link) => ({ from: link.from, to: link.to, status: 'added' as const, link })),
    ...[...before]
      .filter(([key]) => !now.has(key))
      .map(([, link]) => ({ from: link.from, to: link.to, status: 'removed' as const, link })),
  ];

  const [usesBefore, usesNow] = [usesOf(base, toHead), usesOf(head, (id) => id)];
  const gather = (
    status: ElementUseChange['status'],
    uses: typeof usesNow,
    other: typeof usesNow,
  ): ElementUseChange[] =>
    [...uses].flatMap(([key, use]) => (other.has(key) ? [] : [{ ...use, status }]));
  const elementUses = [
    ...gather('added', usesNow, usesBefore),
    ...gather('removed', usesBefore, usesNow),
  ];

  const old = new Map(describedOf(base).map(({ id, description }) => [toHead(id), description]));
  const descriptions = describedOf(head).flatMap(({ id, description }): DescriptionChange[] => {
    const previous = old.get(id);
    if (previous === undefined || previous?.text === description?.text) return [];
    return [{ id, before: previous, after: description }];
  });
  return {
    elements: diffOwnElements(base, head, toHead),
    elementLinks: elementLinks.sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to)),
    elementUses: elementUses.sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to)),
    descriptions,
    toHeadElement: toHead,
  };
}

const usesOf = ({ elementLinks }: Graph, rename: (id: string) => string) =>
  new Map(
    elementLinks.flatMap((link) =>
      link.files.map(({ id, imports }) => {
        const use = { from: rename(id), to: rename(link.to), imports };
        return [linkKey(use.from, use.to), use] as const;
      }),
    ),
  );

const describedOf = ({ nodes, elements }: Graph) => [
  ...nodes.flatMap((node) =>
    node.kind === 'file' || node.description === undefined
      ? []
      : [{ id: node.id, description: node.description }],
  ),
  ...elements,
];

/** The parts of a graph that are about elements, once some modules and links are gone. */
export function keepElements(
  { nodes, elements, elementLinks }: Pick<Graph, 'nodes' | 'elements' | 'elementLinks'>,
  isGone: (nodeId: string) => boolean,
  isCut: (from: string, to: string) => boolean,
): Pick<Graph, 'elements' | 'elementLinks'> {
  const owner = new Map(elements.map((element) => [element.id, element.parent]));
  const place = (id: string): string => owner.get(id) ?? id;
  const known = new Set(nodes.map((node) => node.id));
  return {
    elements: elements.filter((element) => !isGone(element.parent)),
    elementLinks: elementLinks.filter(({ from, to }) => {
      const ends = [place(from), place(to)] as const;
      return ends.every((id) => known.has(id) && !isGone(id)) && !isCut(...ends);
    }),
  };
}

/** Elements under the names that people use, `shared/ui/Button`, and what modules take from them. */
export function indexElements(
  { elements, elementLinks }: Pick<Graph, 'elements' | 'elementLinks'>,
  { prefix, nameOf }: Pick<ModuleIndex, 'prefix' | 'nameOf'>,
) {
  const byName = new Map<string, SharedElement>();
  const names = new Map<string, string>();
  const owners = new Map<string, string>();
  for (const element of elements) {
    const name = element.path.slice(prefix.length);
    byName.set(name, element);
    names.set(element.id, name);
    owners.set(element.id, element.parent);
  }
  const uses = new Map<string, { from: string; to: string }>();
  for (const link of elementLinks) {
    const from = nameOf(owners.get(link.from) ?? link.from);
    const to = names.get(link.to);
    if (from === null || to === undefined || from === nameOf(owners.get(link.to) ?? '')) continue;
    uses.set(linkKey(from, to), { from, to });
  }
  return {
    elements: byName as ReadonlyMap<string, SharedElement>,
    /** Links from other modules by `linkKey` of names. */
    uses: uses as ReadonlyMap<string, { from: string; to: string }>,
    /** The module that holds an element with this name; undefined when there is none. */
    folderOf: (name: string): string | undefined =>
      nameOf(byName.get(name)?.parent ?? '') ?? undefined,
  };
}

/** The element that holds a file; undefined for files outside of the shared layer. */
export function ownersOf(elements: readonly SharedElement[]): ReadonlyMap<string, SharedElement> {
  return new Map(elements.flatMap((element) => element.files.map((file) => [file, element])));
}

/** The layer that has elements, when there is one. */
export function sharedLayerOf({ nodes, elements }: Pick<Graph, 'nodes' | 'elements'>): string | null {
  const [first] = elements;
  if (!first) return null;
  const byId = new Map<string, GraphNode>(nodes.map((node) => [node.id, node]));
  return ancestry(byId, first.parent)[0]?.id ?? null;
}
