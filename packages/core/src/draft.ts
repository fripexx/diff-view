import { z } from 'zod';
import { diffGraphs, diffViolations, type GraphDiff, type ViolationsDiff } from './diff.js';
import { indexElements, keepElements } from './elements.js';
import { indexModules, linkKey, type LayerInfo } from './modules.js';
import { compare } from './order.js';
import { ancestry, rollUp } from './rollup.js';
import { checkGraph, type Rule, type RuleException, type Violation } from './rules.js';
import {
  nodeId,
  parseGraph,
  type ContainerNode,
  type Edge,
  type Graph,
  type GraphNode,
} from './schema.js';

const name = z.string().trim().min(1).max(200);
const about = z.string().trim().max(2000);

/**
 * One step of a design. Modules are named `layer/module`, as in the tree. A link may also lead to
 * an element of the shared layer: `shared/ui/Button`.
 */
export const operationSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('add-module'), module: name, about: about.optional() }),
  z.strictObject({ type: z.literal('remove-module'), module: name }),
  z.strictObject({ type: z.literal('add-link'), from: name, to: name }),
  z.strictObject({ type: z.literal('remove-link'), from: name, to: name }),
  /** What a module is for. An empty text removes the description. */
  z.strictObject({ type: z.literal('describe'), module: name, about }),
]);
export type Operation = z.infer<typeof operationSchema>;

/** A mistake of the person or the agent that makes the draft. The text is meant for them. */
export class DraftError extends Error {}

/** Breaking it is not about imports between layers, so it does not come from a preset. */
export const removedModuleRule = {
  id: 'removed-module',
  title: 'Модуль прибрано, але його ще використовують',
  severity: 'error',
} as const;

const NEW_NAME = /^[a-zA-Z0-9][\w-]*$/;

const isInside = (name: string, module: string): boolean => name.startsWith(`${module}/`);

const mentions = (operation: Operation, module: string): boolean =>
  'module' in operation
    ? operation.module === module
    : operation.from === module || operation.to === module || isInside(operation.to, module);

const isLink = (operation: Operation, type: 'add-link' | 'remove-link', from: string, to: string) =>
  operation.type === type && operation.from === from && operation.to === to;

/** The base graph with the operations applied. Planned modules are containers without files. */
export function applyOperations(
  base: Graph,
  operations: readonly Operation[],
  layers: readonly LayerInfo[],
): { graph: Graph; dangling: Edge[] } {
  const index = indexModules(base, layers);
  const known = indexElements(base, index);
  const removed = new Set<string>();
  const cut = new Set<string>();
  for (const operation of operations) {
    if (operation.type === 'remove-module') removed.add(operation.module);
    if (operation.type === 'remove-link') cut.add(linkKey(operation.from, operation.to));
  }
  const isGone = (id: string): boolean => removed.has(index.nameOf(id) ?? '');

  const nodes = new Map<string, GraphNode>(
    base.nodes.filter((node) => !isGone(node.id)).map((node) => [node.id, { ...node }]),
  );
  // Layers lose what their removed modules had.
  for (const module of removed) {
    const node = index.modules.get(module);
    if (!node || node.kind === 'file') continue;
    const layer = node.parent === null ? undefined : nodes.get(node.parent);
    if (layer?.kind !== 'layer') continue;
    layer.files -= node.files;
    layer.loc -= node.loc;
    layer.tests = {
      files: layer.tests.files - node.tests.files,
      loc: layer.tests.loc - node.tests.loc,
    };
  }

  const container = (kind: ContainerNode['kind'], path: string, parent: string | null): string => {
    const id = nodeId(kind, path);
    if (!nodes.has(id)) {
      nodes.set(id, {
        ...{ id, kind, path, parent, name: path.split('/').at(-1) ?? path },
        ...{ loc: 0, files: 0, internalImports: 0, tests: { files: 0, loc: 0 } },
      });
    }
    return id;
  };
  const planned = new Map<string, string>();
  for (const operation of operations) {
    if (operation.type !== 'add-module') continue;
    const [layerName = '', ...rest] = operation.module.split('/');
    const layer = container('layer', `${index.prefix}${layerName}`, null);
    if (rest.length === 0) {
      planned.set(operation.module, layer);
      continue;
    }
    const kind = layers.find((item) => item.name === layerName)?.sliced ? 'slice' : 'segment';
    planned.set(operation.module, container(kind, `${index.prefix}${operation.module}`, layer));
  }

  const { elements, elementLinks } = keepElements(base, isGone, (from, to) => {
    const [source, target] = [index.nameOf(from) ?? '', index.nameOf(to) ?? ''];
    return cut.has(linkKey(source, target));
  });
  const nameOfElement = new Map([...known.elements].map(([name, { id }]) => [id, name]));
  const ownerOf = new Map(base.elements.map(({ id, parent }) => [id, parent]));
  const userOf = (from: string): string => index.nameOf(ownerOf.get(from) ?? from) ?? '';
  const keptLinks = elementLinks.filter(
    ({ from, to }) => !cut.has(linkKey(userOf(from), nameOfElement.get(to) ?? '')),
  );
  // Files of an element go with the link to it. An index file of the whole folder stays in use
  // for as long as the module takes something else from there.
  const elementOfFile = new Map(
    [...known.elements].flatMap(([name, { files }]) => files.map((file) => [file, name] as const)),
  );
  const stillUsed = new Set(
    keptLinks.map(({ from, to }) =>
      linkKey(userOf(from), index.nameOf(ownerOf.get(to) ?? to) ?? ''),
    ),
  );
  const abandoned = new Set(
    operations.flatMap((operation) => {
      if (operation.type !== 'remove-link') return [];
      const key = linkKey(operation.from, known.folderOf(operation.to) ?? '');
      return known.elements.has(operation.to) && !stillUsed.has(key) ? [key] : [];
    }),
  );
  const isCut = (edge: Edge): boolean => {
    const key = index.edgeName(edge);
    const element = elementOfFile.get(edge.to);
    return (
      cut.has(key) ||
      abandoned.has(key) ||
      (element !== undefined && cut.has(linkKey(index.nameOf(edge.from) ?? '', element)))
    );
  };

  const edges: Edge[] = [];
  const dangling: Edge[] = [];
  for (const edge of base.edges) {
    if (isGone(edge.from) || isCut(edge)) continue;
    (isGone(edge.to) ? dangling : edges).push(edge);
  }
  const sharedFolders = new Set(base.elements.map((element) => element.parent));
  const idOf = (module: string): string | undefined =>
    planned.get(module) ?? index.modules.get(module)?.id;
  const drawn = new Map<string, Edge>();
  for (const operation of operations) {
    if (operation.type !== 'add-link') continue;
    const element = known.elements.get(operation.to);
    const [from, to] = [idOf(operation.from), element?.parent ?? idOf(operation.to)];
    if (from === undefined || to === undefined || !nodes.has(from) || !nodes.has(to)) continue;
    // Links to several elements of one folder are one link between modules.
    const edge = drawn.get(linkKey(from, to));
    if (edge) edge.imports += 1;
    else {
      drawn.set(linkKey(from, to), {
        ...{ from, to, imports: 1, typeImports: 0, dynamicImports: 0 },
        ...{ typeOnly: false, loading: 'static' as const },
      });
    }
    // An older draft may name only the folder, so that is where its link leads.
    if (element || sharedFolders.has(to)) {
      keptLinks.push({ from, to: element?.id ?? to, imports: 1, names: [], typeOnly: false, files: [] });
    }
  }
  edges.push(...drawn.values());
  for (const operation of operations) {
    if (operation.type !== 'add-module' && operation.type !== 'describe') continue;
    const node = nodes.get(idOf(operation.module) ?? '');
    if (!node || node.kind === 'file') continue;
    node.description = operation.about ? { text: operation.about, source: 'draft' } : null;
  }
  edges.sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to));

  for (const node of nodes.values()) if (node.kind !== 'file') node.internalImports = 0;
  for (const edge of edges) {
    const around = new Set(ancestry(nodes, edge.to));
    for (const node of ancestry(nodes, edge.from)) {
      if (node.kind !== 'file' && around.has(node)) node.internalImports += edge.imports;
    }
  }

  const elementIds = new Set(elements.map((element) => element.id));
  const usage = {
    ...base.usage,
    links: base.usage.links.filter(({ from, to }) => {
      if (!elementIds.has(to) && !nodes.has(to)) return false;
      const target = index.nameOf(ownerOf.get(to) ?? to) ?? '';
      return ![target, nameOfElement.get(to) ?? ''].some((end) => cut.has(linkKey(userOf(from), end)));
    }),
  };
  const isKept = ({ from }: { from: string }): boolean => nodes.has(from);
  const graph = parseGraph({
    ...base,
    nodes: [...nodes.values()].sort(
      (a, b) => compare(a.path, b.path) || compare(a.kind, b.kind),
    ),
    edges,
    ...{ elements, elementLinks: keptLinks, usage },
    rollups: { modules: rollUp(nodes, edges, 'module'), layers: rollUp(nodes, edges, 'layer') },
    unresolved: base.unresolved.filter(isKept),
    skippedImports: base.skippedImports.filter(isKept),
    externals: base.externals
      .map((item) => ({ ...item, importedBy: item.importedBy.filter((id) => nodes.has(id)) }))
      .filter((item) => item.importedBy.length > 0),
  } satisfies Graph);
  return { graph, dangling };
}

/**
 * Adds a step to a draft. Steps that cancel each other disappear, so the list always says only
 * how the draft differs from its base.
 */
export function addOperation(
  base: Graph,
  operations: readonly Operation[],
  operation: Operation,
  layers: readonly LayerInfo[],
): Operation[] {
  const { graph } = applyOperations(base, operations, layers);
  const index = indexModules(graph, layers);
  const { modules, links } = index;
  const { elements, uses } = indexElements(graph, index);
  const without = (test: (item: Operation) => boolean): Operation[] =>
    operations.filter((item) => !test(item));
  const need = (module: string): void => {
    if (!modules.has(module)) throw new DraftError(`У чернетці немає модуля ${module}`);
  };
  const isUsed = (from: string, to: string): boolean =>
    links.has(linkKey(from, to)) || uses.has(linkKey(from, to));

  switch (operation.type) {
    case 'add-module': {
      const { module } = operation;
      if (modules.has(module)) throw new DraftError(`Модуль ${module} уже є`);
      const isBack = (item: Operation): boolean =>
        item.type === 'remove-module' && item.module === module;
      if (operations.some(isBack)) return without(isBack);
      const [layerName = '', ...rest] = module.split('/');
      const layer = layers.find((item) => item.name === layerName);
      if (!layer) {
        const known = layers.map((item) => item.name).join(', ');
        throw new DraftError(`Немає шару ${layerName}. Є: ${known}`);
      }
      const isTop = layer === layers[0] && !layer.sliced;
      if (isTop ? rest.length > 0 : rest.length !== 1) {
        throw new DraftError(
          isTop ? `Шар ${layerName} є одним модулем` : 'Модуль називають так: шар/назва',
        );
      }
      if (!rest.every((part) => NEW_NAME.test(part))) {
        throw new DraftError('У назві дозволено лише латинські літери, цифри й дефіс');
      }
      return [...operations, operation];
    }
    case 'remove-module': {
      const { module } = operation;
      need(module);
      const isPlanned = operations.some(
        (item) => item.type === 'add-module' && item.module === module,
      );
      const rest = without((item) => mentions(item, module));
      return isPlanned ? rest : [...rest, operation];
    }
    case 'add-link': {
      const { from, to } = operation;
      need(from);
      if (!elements.has(to)) need(to);
      if (from === to || isInside(to, from)) {
        throw new DraftError('Модуль не може залежати сам від себе');
      }
      const isBack = (item: Operation): boolean => isLink(item, 'remove-link', from, to);
      if (operations.some(isBack)) {
        // With the whole folder back, links to its elements may be there already.
        return rebaseOperations(base, without(isBack), layers).operations;
      }
      if (isUsed(from, to)) throw new DraftError(`Звʼязок ${from} → ${to} уже є`);
      return [...operations, operation];
    }
    case 'remove-link': {
      const { from, to } = operation;
      if (!isUsed(from, to)) throw new DraftError(`Звʼязку ${from} → ${to} немає`);
      // Without the folder there are no links to its elements either.
      const rest = without(
        (item) =>
          isLink(item, 'add-link', from, to) ||
          ((item.type === 'add-link' || item.type === 'remove-link') &&
            item.from === from &&
            isInside(item.to, to)),
      );
      if (elements.has(to)) return rest.length < operations.length ? rest : [...rest, operation];
      const left = indexModules(applyOperations(base, rest, layers).graph, layers).links;
      return left.has(linkKey(from, to)) ? [...rest, operation] : rest;
    }
    case 'describe': {
      const { module, about: text } = operation;
      need(module);
      if (operations.some((item) => item.type === 'add-module' && item.module === module)) {
        return operations.map((item) =>
          item.type === 'add-module' && item.module === module
            ? { type: 'add-module', module, ...(text === '' ? {} : { about: text }) }
            : item,
        );
      }
      const rest = without((item) => item.type === 'describe' && item.module === module);
      return text === '' ? rest : [...rest, operation];
    }
  }
}

/** Keeps the steps that still make sense on another base, for example a newer main. */
export function rebaseOperations(
  base: Graph,
  operations: readonly Operation[],
  layers: readonly LayerInfo[],
): { operations: Operation[]; dropped: Operation[] } {
  let kept: Operation[] = [];
  const dropped: Operation[] = [];
  for (const operation of operations) {
    try {
      kept = addOperation(base, kept, operation, layers);
    } catch (error) {
      if (!(error instanceof DraftError)) throw error;
      dropped.push(operation);
    }
  }
  return { operations: kept, dropped };
}

export interface DraftRules {
  layers: readonly LayerInfo[];
  rules: readonly Rule[];
  exceptions?: readonly RuleException[];
}

export interface DraftResult {
  /** From the base to the draft, in the same form as between two branches. */
  diff: GraphDiff;
  violations: ViolationsDiff;
}

/** Applies the draft and checks it with the same engine as real code. */
export function evaluateDraft(
  base: Graph,
  operations: readonly Operation[],
  { layers, rules, exceptions = [] }: DraftRules,
): DraftResult {
  const { graph, dangling } = applyOperations(base, operations, layers);
  // One message for a pair of modules says as much as a message for every file.
  const nodes = new Map(base.nodes.map((node) => [node.id, node]));
  const unfinished = rollUp(nodes, dangling, 'module').map(
    ({ from, to, imports, typeOnly }): Violation => ({
      type: 'import',
      rule: removedModuleRule.id,
      severity: removedModuleRule.severity,
      ...{ from, to, imports, typeOnly },
    }),
  );
  return {
    diff: diffGraphs(base, graph),
    violations: diffViolations(checkGraph(base, rules, exceptions).violations, [
      ...unfinished,
      ...checkGraph(graph, rules, exceptions).violations,
    ]),
  };
}

/**
 * Tells which rules a new link would break. Made for asking about many links in a row, so it works
 * on modules only: rules look at the folder of an element, not at the element.
 */
export function createLinkCheck(
  graph: Graph,
  { layers, rules }: Pick<DraftRules, 'layers' | 'rules'>,
): (from: string, to: string) => string[] {
  const index = indexModules(graph, layers);
  const { modules } = index;
  const { folderOf } = indexElements(graph, index);
  const nodes = graph.nodes.filter((node) => node.kind !== 'file');
  const ids = new Set(nodes.map((node) => node.id));
  const links = graph.rollups.modules.filter((edge) => ids.has(edge.from) && ids.has(edge.to));
  const cycleRules = rules.filter((rule) => rule.type === 'module-cycles');
  const otherRules = rules.filter((rule) => rule.type !== 'module-cycles');

  return (from, to) => {
    const [source, target] = [modules.get(from), modules.get(folderOf(to) ?? to)];
    if (!source || !target) return [];
    const edge: Edge = {
      ...{ from: source.id, to: target.id, imports: 1, typeImports: 0, dynamicImports: 0 },
      ...{ typeOnly: false, loading: 'static' },
    };
    const direct = checkGraph({ nodes, edges: [edge] }, otherRules).violations;
    // The link closes a cycle when there is a way back already.
    const cycles = checkGraph({ nodes, edges: [...links, edge] }, cycleRules).violations.filter(
      (item) =>
        item.type === 'cycle' &&
        item.members.includes(source.id) &&
        item.members.includes(target.id),
    );
    return [...new Set([...direct, ...cycles].map((item) => item.rule))];
  };
}
