import { z } from 'zod';
import { compareDeadEnds, deadEndChangeSchema, deadEndsSchema } from './deadEnds.js';
import {
  descriptionChangeSchema,
  diffElements,
  elementChangeSchema,
  elementLinkChangeSchema,
  elementUseChangeSchema,
} from './elements.js';
import { compare } from './order.js';
import { rollUp } from './rollup.js';
import { violationSchema, type Violation } from './rules.js';
import { graphSchema, nodeId, type Edge, type Graph, type GraphNode } from './schema.js';

/**
 * A container counts as moved when more than this share of its files moved into the same new
 * container, the old one is gone and the new one did not exist before.
 */
export const MOVE_THRESHOLD = 0.5;

/** A file rename found outside of the graph, for example by git. */
export interface Rename {
  from: string;
  to: string;
  /** From 0 to 1. */
  similarity: number;
}

const count = z.int().nonnegative();

export const moveSchema = z.strictObject({
  from: z.string(),
  to: z.string(),
  /** Files: similarity of the content. Containers: share of the files that moved along. */
  similarity: z.number().min(0).max(1),
  /** Moves are never certain: they are deduced from similar content. */
  guess: z.literal(true),
});
export type Move = z.infer<typeof moveSchema>;

const nodeStateSchema = z.strictObject({
  id: z.string(),
  path: z.string(),
  loc: count,
  /** 1 for a file. */
  files: count,
});

export const nodeChangeSchema = z.strictObject({
  /** Id in head; for a removed node, its id in base. */
  id: z.string(),
  kind: z.enum(['layer', 'slice', 'segment', 'file']),
  status: z.enum(['added', 'removed', 'changed', 'moved']),
  /** Files: other content. Containers: other files inside, or other content of them. */
  contentChanged: z.boolean(),
  before: nodeStateSchema.nullable(),
  after: nodeStateSchema.nullable(),
  /** Only for `moved`. */
  similarity: z.number().min(0).max(1).optional(),
});
export type NodeChange = z.infer<typeof nodeChangeSchema>;

const edgeStateSchema = z.strictObject({
  imports: z.int().positive(),
  typeImports: count,
  dynamicImports: count,
});

export const edgeChangeSchema = z.strictObject({
  /** Ids in head; for a node that is gone, its id in base. */
  from: z.string(),
  to: z.string(),
  status: z.enum(['added', 'removed', 'changed']),
  before: edgeStateSchema.nullable(),
  after: edgeStateSchema.nullable(),
});
export type EdgeChange = z.infer<typeof edgeChangeSchema>;

const sizeSchema = z.strictObject({
  files: count,
  loc: count,
  testFiles: count,
  testLoc: count,
});

export const graphDiffSchema = z.strictObject({
  /** The head graph; moved nodes have `movedFrom`. */
  head: graphSchema,
  size: z.strictObject({ before: sizeSchema, after: sizeSchema }),
  /** Unchanged nodes are not listed. */
  nodes: z.array(nodeChangeSchema),
  edges: z.strictObject({
    files: z.array(edgeChangeSchema),
    segments: z.array(edgeChangeSchema),
    modules: z.array(edgeChangeSchema),
    layers: z.array(edgeChangeSchema),
  }),
  moves: z.array(moveSchema),
  /** Parts of the shared layer. More exact than `nodes` and `edges`, and not counted among them. */
  elements: z.array(elementChangeSchema),
  elementLinks: z.array(elementLinkChangeSchema),
  /** The same for single files. */
  elementUses: z.array(elementUseChangeSchema),
  /** Other words about the same module. Not a change of the architecture. */
  descriptions: z.array(descriptionChangeSchema),
  /** What does not reach the application. It breaks no rules and fails no check. */
  deadEnds: deadEndsSchema,
  deadEndChanges: z.array(deadEndChangeSchema),
});
export type GraphDiff = z.infer<typeof graphDiffSchema>;

const indexNodes = (graph: Graph): Map<string, GraphNode> =>
  new Map(graph.nodes.map((node) => [node.id, node]));

/** Files of every container at any depth. */
function filesByContainer(nodes: ReadonlyMap<string, GraphNode>) {
  const result = new Map<string, Extract<GraphNode, { kind: 'file' }>[]>();
  for (const node of nodes.values()) {
    if (node.kind !== 'file') continue;
    for (let parent = node.parent; parent !== null; parent = nodes.get(parent)?.parent ?? null) {
      const files = result.get(parent);
      if (files) files.push(node);
      else result.set(parent, [node]);
    }
  }
  return result;
}

/** Turns file renames into moves of files and of the containers around them. */
export function detectMoves(base: Graph, head: Graph, renames: readonly Rename[]): Move[] {
  const before = indexNodes(base);
  const after = indexNodes(head);
  const fileMoves = new Map<string, Move>();
  const taken = new Set<string>();
  for (const { from, to, similarity } of renames) {
    const move: Move = { from: nodeId('file', from), to: nodeId('file', to), similarity, guess: true };
    const gone = before.has(move.from) && !after.has(move.from);
    const appeared = after.has(move.to) && !before.has(move.to);
    if (!gone || !appeared || fileMoves.has(move.from) || taken.has(move.to)) continue;
    fileMoves.set(move.from, move);
    taken.add(move.to);
  }

  const containerMoves: Move[] = [];
  for (const [id, files] of filesByContainer(before)) {
    const container = before.get(id);
    if (!container || after.has(id)) continue;
    const arrivals = new Map<string, number>();
    for (const file of files) {
      const target = after.get(fileMoves.get(file.id)?.to ?? '');
      let parent = target?.parent ?? null;
      while (parent !== null) {
        const node = after.get(parent);
        if (node?.kind === container.kind && !before.has(parent)) {
          arrivals.set(parent, (arrivals.get(parent) ?? 0) + 1);
        }
        parent = node?.parent ?? null;
      }
    }
    for (const [to, arrived] of arrivals) {
      const similarity = arrived / files.length;
      if (similarity > MOVE_THRESHOLD) containerMoves.push({ from: id, to, similarity, guess: true });
    }
  }

  // Two containers may merge into one new container: the bigger share wins, the other is removed.
  const winners = new Map<string, Move>();
  for (const move of containerMoves) {
    const rival = winners.get(move.to);
    const files = (item: Move): number => {
      const node = before.get(item.from);
      return node && node.kind !== 'file' ? node.files * item.similarity : 0;
    };
    if (!rival || files(move) > files(rival)) winners.set(move.to, move);
  }
  return [...fileMoves.values(), ...winners.values()].sort((a, b) => compare(a.to, b.to));
}

const stateOf = (node: GraphNode) => ({
  id: node.id,
  path: node.path,
  loc: node.loc,
  files: node.kind === 'file' ? 1 : node.files,
});

const sizeOf = (graph: Graph) => {
  const files = graph.nodes.filter((node) => node.kind === 'file');
  return {
    files: files.length,
    loc: files.reduce((sum, file) => sum + file.loc, 0),
    testFiles: graph.tests.files,
    testLoc: graph.tests.loc,
  };
};

function diffEdges(base: Edge[], head: Edge[], toHead: (id: string) => string): EdgeChange[] {
  const key = (from: string, to: string): string => `${from}\n${to}`;
  const pick = ({ imports, typeImports, dynamicImports }: Edge) => ({
    imports,
    typeImports,
    dynamicImports,
  });
  const before = new Map(
    base.map((edge) => {
      const [from, to] = [toHead(edge.from), toHead(edge.to)];
      return [key(from, to), { ...edge, from, to }];
    }),
  );
  const changes: EdgeChange[] = [];
  for (const edge of head) {
    const { from, to } = edge;
    const old = before.get(key(from, to));
    before.delete(key(from, to));
    if (!old) changes.push({ from, to, status: 'added', before: null, after: pick(edge) });
    else if (
      old.imports !== edge.imports ||
      old.typeImports !== edge.typeImports ||
      old.dynamicImports !== edge.dynamicImports
    ) {
      changes.push({ from, to, status: 'changed', before: pick(old), after: pick(edge) });
    }
  }
  for (const old of before.values()) {
    changes.push({ from: old.from, to: old.to, status: 'removed', before: pick(old), after: null });
  }
  return changes.sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to));
}

/** Ids of base in terms of head. A node that is gone keeps its id. */
export function idsInHead(moves: readonly Move[]): (id: string) => string {
  const targets = new Map(moves.map((move) => [move.from, move.to]));
  return (id) => targets.get(id) ?? id;
}

export function diffGraphs(base: Graph, head: Graph, moves: readonly Move[] = []): GraphDiff {
  const before = indexNodes(base);
  const after = indexNodes(head);
  const moveTo = new Map(moves.map((move) => [move.to, move]));
  const toHead = idsInHead(moves);
  const filesBefore = filesByContainer(before);
  const filesAfter = filesByContainer(after);

  /** What is inside: relative paths and content, so moving a folder does not change it. */
  const fingerprint = (node: GraphNode, files: ReturnType<typeof filesByContainer>): string =>
    node.kind === 'file'
      ? node.hash
      : (files.get(node.id) ?? [])
          .map((file) => `${file.path.slice(node.path.length)} ${file.hash}`)
          .sort(compare)
          .join('\n');

  const nodes: NodeChange[] = [];
  const matched = new Set<string>();
  for (const node of head.nodes) {
    const move = moveTo.get(node.id);
    const old = before.get(move?.from ?? node.id);
    const common = { id: node.id, kind: node.kind, after: stateOf(node) };
    if (!old) {
      nodes.push({ ...common, status: 'added', contentChanged: true, before: null });
      continue;
    }
    matched.add(old.id);
    const contentChanged = fingerprint(old, filesBefore) !== fingerprint(node, filesAfter);
    if (move) {
      nodes.push({
        ...common,
        status: 'moved',
        contentChanged,
        before: stateOf(old),
        similarity: move.similarity,
      });
    } else if (contentChanged) {
      nodes.push({ ...common, status: 'changed', contentChanged, before: stateOf(old) });
    }
  }
  for (const old of base.nodes) {
    if (matched.has(old.id)) continue;
    nodes.push({
      id: old.id,
      kind: old.kind,
      status: 'removed',
      contentChanged: true,
      before: stateOf(old),
      after: null,
    });
  }

  const edgesAt = (level: 'segment' | 'module' | 'layer'): EdgeChange[] =>
    diffEdges(rollUp(before, base.edges, level), rollUp(after, head.edges, level), toHead);

  const { toHeadElement, ...parts } = diffElements(base, head, moves);
  return {
    head: {
      ...head,
      nodes: head.nodes.map((node) => {
        const move = moveTo.get(node.id);
        return move ? { ...node, movedFrom: move.from } : node;
      }),
    },
    size: { before: sizeOf(base), after: sizeOf(head) },
    nodes: nodes.sort((a, b) => compare(a.id, b.id)),
    edges: {
      files: diffEdges(base.edges, head.edges, toHead),
      segments: edgesAt('segment'),
      modules: edgesAt('module'),
      layers: edgesAt('layer'),
    },
    moves: [...moves],
    ...parts,
    ...compareDeadEnds(base, head, toHeadElement),
  };
}

export const violationsDiffSchema = z.strictObject({
  /** Violations of head. */
  current: z.array(
    z.strictObject({ status: z.enum(['new', 'existing']), violation: violationSchema }),
  ),
  /** Violations of base that head does not have. Nodes that still exist have their ids in head. */
  resolved: z.array(violationSchema),
});
export type ViolationsDiff = z.infer<typeof violationsDiffSchema>;

/**
 * An import is an old violation when base breaks the same rule between the same two nodes.
 * A cycle is old when all its members were already in one cycle, so growing makes it new.
 */
export function diffViolations(
  base: readonly Violation[],
  head: readonly Violation[],
  moves: readonly Move[] = [],
): ViolationsDiff {
  const toHead = idsInHead(moves);
  const old = base.map((violation): Violation =>
    violation.type === 'import'
      ? { ...violation, from: toHead(violation.from), to: toHead(violation.to) }
      : {
          ...violation,
          members: violation.members.map(toHead).sort(compare),
          path: violation.path.map(toHead),
        },
  );
  const same = (before: Violation, now: Violation): boolean => {
    if (before.rule !== now.rule) return false;
    if (before.type === 'import' && now.type === 'import') {
      return before.from === now.from && before.to === now.to;
    }
    if (before.type === 'cycle' && now.type === 'cycle') {
      const members = new Set(before.members);
      return now.members.every((id) => members.has(id));
    }
    return false;
  };
  return {
    current: head.map((violation) => ({
      status: old.some((item) => same(item, violation)) ? 'existing' : 'new',
      violation,
    })),
    resolved: old.filter((item) => !head.some((violation) => same(item, violation))),
  };
}
