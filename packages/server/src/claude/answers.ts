import type { ArchitectureConfig, OpenedReview, Review, WorkingState } from '@archview/analyzer';
import {
  explainViolation,
  type DeadEnd,
  indexModules,
  type Description,
  type ElementLink,
  type Graph,
  type GraphDiff,
  type GraphNode,
  type ModuleIndex,
  type PlanComparison,
  type PlanItem,
  type Violation,
  type ViolationsDiff,
} from '@archview/core';
import type { DesignView } from '../design/design.js';

/** What agents get. Modules are named `layer/module`, as in plans; files by their paths. */

const pathOf = (id: string): string => id.replace(/^\w+:/, '');

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Fields without a value only take space. */
const dropEmpty = <T extends object>(value: T): Partial<T> =>
  Object.fromEntries(
    Object.entries(value).filter(
      ([, item]) =>
        item !== undefined &&
        item !== null &&
        item !== false &&
        !(Array.isArray(item) && item.length === 0),
    ),
  ) as Partial<T>;

export function tellViolation(violation: Violation, config: Pick<ArchitectureConfig, 'rules'>) {
  const title = config.rules.find((rule) => rule.id === violation.rule)?.title ?? violation.rule;
  const where =
    violation.type === 'import'
      ? `${pathOf(violation.from)} -> ${pathOf(violation.to)}`
      : [...violation.path, ...violation.path.slice(0, 1)].map(pathOf).join(' -> ');
  return {
    rule: violation.rule,
    severity: violation.severity,
    where,
    why: explainViolation(violation, title),
  };
}

const isActive = (violation: Violation): boolean => violation.exception === undefined;

const tellViolations = (violations: ViolationsDiff, config: ArchitectureConfig) => {
  const of = (status: 'new' | 'existing'): Violation[] =>
    violations.current
      .filter((item) => item.status === status && isActive(item.violation))
      .map((item) => item.violation);
  return {
    new_violations: of('new').map((violation) => tellViolation(violation, config)),
    old_violations: of('existing').length,
  };
};

function usesOf(index: ModuleIndex): Map<string, string[]> {
  const uses = new Map<string, string[]>();
  for (const { from, to } of index.links.values()) uses.set(from, [...(uses.get(from) ?? []), to]);
  return uses;
}

const descriptionOf = (node: GraphNode): Description | null =>
  node.kind === 'file' ? null : (node.description ?? null);

export function tellArchitecture(graph: Graph, config: ArchitectureConfig, layer?: string) {
  const { preset, rules, exceptions } = config;
  const index = indexModules(graph, preset.layers);
  const uses = usesOf(index);
  const names = [...index.modules.keys()].sort(byText);
  const isInLayer = (name: string, of: string): boolean => name === of || name.startsWith(`${of}/`);
  return {
    project: graph.project.name,
    source_root: graph.project.sourceRoot,
    preset: preset.name,
    layers: Object.fromEntries(
      preset.layers
        .filter((item) => layer === undefined || item.name === layer)
        .map((item) => [item.name, names.filter((name) => isInLayer(name, item.name))] as const)
        .filter(([, modules]) => modules.length > 0)
        .map(([name, modules]) => [
          name,
          Object.fromEntries(
            modules.map((module) => {
              const lines = index.modules.get(module)?.loc ?? 0;
              const own = (uses.get(module) ?? []).sort(byText);
              return [module, `${lines} lines${own.length > 0 ? `, uses ${own.join(', ')}` : ''}`];
            }),
          ),
        ]),
    ),
    rules: rules
      .filter((rule) => rule.severity !== 'off')
      .map((rule) => `${rule.id} (${rule.severity}): ${rule.title}`),
    ...dropEmpty({ exceptions }),
  };
}

/** `shared/ui/Poster` for an element, the name of the module for anything else. */
const elementNames = (index: ModuleIndex, graph: Graph): ((id: string) => string | null) => {
  const known = new Map(graph.elements.map((element) => [element.id, element]));
  return (id) => {
    const element = known.get(id);
    if (element) return `${index.nameOf(element.parent)}/${element.name}`;
    return index.nodes.has(id) ? index.nameOf(id) : null;
  };
};

const tellNames = ({ names }: Pick<ElementLink, 'names'>): string =>
  names.length > 0 ? ` (${names.map((item) => item.name).join(', ')})` : '';

/** What exactly a module takes from the shared layer, or who uses what it holds. */
function tellElements(graph: Graph, index: ModuleIndex, name: string) {
  const known = elementNames(index, graph);
  const nameOf = (id: string): string => known(id) ?? pathOf(id);
  const own = graph.elements.filter((element) => index.nameOf(element.parent) === name);
  const uses = graph.elementLinks.filter(
    ({ from }) => !from.startsWith('element:') && index.nameOf(from) === name,
  );
  return dropEmpty({
    uses_elements: uses.map((link) => `${nameOf(link.to)}${tellNames(link)}`).sort(byText),
    elements: own.map((element) => ({
      name: element.name,
      ...dropEmpty({ about: element.description?.text }),
      used_by: [
        ...new Set(
          graph.elementLinks.filter((link) => link.to === element.id).map(({ from }) => nameOf(from)),
        ),
      ].sort(byText),
    })),
  });
}

/** Null when there is no such module. */
export function tellModule(
  { head, config, violations }: Pick<WorkingState, 'head' | 'config' | 'violations'>,
  name: string,
) {
  const index = indexModules(head, config.preset.layers);
  const node = index.modules.get(name);
  if (!node) return null;
  const links = [...index.links.values()];
  const importsBetween = (from: string, to: string): string[] =>
    head.edges
      .filter((edge) => index.nameOf(edge.from) === from && index.nameOf(edge.to) === to)
      .map((edge) => `${pathOf(edge.from)} -> ${pathOf(edge.to)}`);
  const tell = (end: 'from' | 'to') =>
    Object.fromEntries(
      links
        .filter((link) => link[end === 'to' ? 'from' : 'to'] === name)
        .sort((a, b) => byText(a[end], b[end]))
        .map((link) => [link[end], importsBetween(link.from, link.to)]),
    );
  const touches = (violation: Violation): boolean =>
    (violation.type === 'import' ? [violation.from, violation.to] : violation.members).some(
      (id) => index.nameOf(id) === name,
    );
  return {
    module: name,
    path: node.path,
    lines: node.loc,
    ...dropEmpty({ about: descriptionOf(node)?.text }),
    files: head.nodes
      .filter((item) => item.kind === 'file' && index.nameOf(item.id) === name)
      .map((item) => `${item.path} (${item.loc})`),
    uses: tell('to'),
    used_by: tell('from'),
    ...tellElements(head, index, name),
    ...dropEmpty({
      violations: violations.current
        .filter((item) => isActive(item.violation) && touches(item.violation))
        .map(({ status, violation }) => ({ status, ...tellViolation(violation, config) })),
    }),
  };
}

export interface Changes {
  config: ArchitectureConfig;
  base: Graph;
  head: Graph;
  diff: GraphDiff;
  violations: ViolationsDiff;
  /** Changed files that are not in the graph: dependencies, routes, tests, texts. */
  otherFiles?: Review['otherFiles'];
}

/** What has changed between two versions, first by modules and then by files. */
export function tellChanges({ config, base, head, diff, violations, otherFiles }: Changes) {
  const { layers } = config.preset;
  const [before, after] = [indexModules(base, layers), indexModules(head, layers)];
  const moved = new Map(diff.moves.map((move) => [move.to, move.from]));
  const changed = new Map(diff.nodes.map((node) => [node.id, node]));

  const modules: Record<string, string> = {};
  for (const name of new Set([...before.modules.keys(), ...after.modules.keys()])) {
    const [old, now] = [before.modules.get(name), after.modules.get(name)];
    const node = changed.get(now?.id ?? old?.id ?? '');
    if (!node) continue;
    const from = now && moved.get(now.id);
    if (node.status === 'removed' && old && diff.moves.some((move) => move.from === old.id)) continue;
    const lines = `${node.before?.loc ?? 0} -> ${node.after?.loc ?? 0} lines`;
    modules[name] = `${node.status}${from ? ` from ${pathOf(from)}` : ''}, ${lines}`;
  }
  const links = (one: ModuleIndex, other: ModuleIndex): string[] =>
    [...one.links.values()]
      .filter((link) => !other.links.has(`${link.from}\n${link.to}`))
      .map((link) => `${link.from} -> ${link.to}`)
      .sort(byText);
  const names = [elementNames(after, head), elementNames(before, base)] as const;
  const nameOf = (id: string): string => names[0](id) ?? names[1](id) ?? pathOf(id);
  const elementLinks = (status: 'added' | 'removed'): string[] =>
    diff.elementLinks
      .filter((change) => change.status === status)
      .map(({ link, from, to }) => `${nameOf(from)} -> ${nameOf(to)}${tellNames(link)}`)
      .sort(byText);
  const deadEnds = (status: 'new' | 'resolved'): string[] =>
    diff.deadEndChanges.filter((change) => change.status === status).map(({ id }) => nameOf(id));
  return {
    size: diff.size,
    modules,
    ...dropEmpty({
      new_links: links(after, before),
      removed_links: links(before, after),
      files: diff.nodes
        .filter((node) => node.kind === 'file')
        .map(({ id, status, before: old, after: now }) => {
          const path = pathOf(id);
          const from = status === 'moved' && old ? ` from ${old.path}` : '';
          return `${status} ${path}${from} (${old?.loc ?? 0} -> ${now?.loc ?? 0})`;
        }),
      other_files: otherFiles?.map(({ path, status }) => `${status} ${path}`),
      new_element_links: elementLinks('added'),
      removed_element_links: elementLinks('removed'),
      changed_descriptions: diff.descriptions.map(({ id }) => nameOf(id)),
      new_dead_ends: deadEnds('new'),
      resolved_dead_ends: deadEnds('resolved'),
    }),
    ...tellViolations(violations, config),
    fixed_violations: violations.resolved.map((violation) => tellViolation(violation, config)),
  };
}

const REASONS: Record<DeadEnd['kind'], string> = {
  unused: 'nobody uses it',
  broken: 'it uses others, but nobody uses it: the chain from app breaks here',
  'dead-users': 'only other dead ends use it',
};
const DOUBTS: Record<DeadEnd['doubts'][number]['reason'], string> = {
  'whole-folder': 'imports the whole folder',
  'lost-name': 'takes a name that was not found in any file',
  pattern: 'imports by a name that is known only at run time',
  'runs-on-load': 'loads it, and it does something right away',
  outside: 'uses it, but it is a file outside of the layers',
};

/** Code that the application never reaches, the same list as on the screen. */
export function tellDeadEnds({ config, base, head, diff }: Omit<Changes, 'violations'>, layer?: string) {
  const { deadEnds, deadEndChanges } = diff;
  if (deadEnds.entries.length === 0) {
    return {
      starts_at: [],
      note: 'It is unknown where the application starts, so nothing can be told. Name the files or folders in the list "entries" of architecture.yaml.',
    };
  }
  const { layers } = config.preset;
  const known = [
    elementNames(indexModules(head, layers), head),
    elementNames(indexModules(base, layers), base),
  ];
  const nameOf = (id: string): string => known[0]?.(id) ?? known[1]?.(id) ?? pathOf(id);
  const isWanted = (id: string): boolean =>
    layer === undefined || nameOf(id) === layer || nameOf(id).startsWith(`${layer}/`);
  const changes = new Map(deadEndChanges.map((change) => [change.id, change]));
  return {
    starts_at: deadEnds.entries.map(({ source, path }) => `${path} (${source})`),
    dead_ends: deadEnds.items
      .filter(({ id }) => isWanted(id))
      .map(({ id, kind, isSure, doubts, users, tests }) => ({
        name: nameOf(id),
        reason: REASONS[kind],
        status: changes.get(id)?.status ?? 'existing',
        ...dropEmpty({
          used_by: users.map(nameOf),
          not_used_any_more_by: changes.get(id)?.lostUsers,
          used_in_tests: tests,
          maybe_used: isSure
            ? []
            : doubts.length > 0
              ? doubts.map(({ reason, path }) => `${path} ${DOUBTS[reason]}`)
              : ['one of its users may be used'],
        }),
      })),
    ...dropEmpty({
      resolved: deadEndChanges
        .filter(({ id, status }) => status === 'resolved' && isWanted(id))
        .map(({ id }) => nameOf(id)),
      used_only_as_types: deadEnds.typesOnly.filter(isWanted).map(nameOf),
      cannot_follow: deadEnds.untraced.map(({ path, line, text }) => `${path}:${line} ${text}`),
    }),
  };
}

/** Lines around a change that make it readable. */
const CONTEXT = 5;
/** Claude Code cuts longer answers. */
const MAX_CODE = 60_000;
const MARKS = { added: '+', removed: '-', same: ' ' };

/** Code of one file in a branch that may not be checked out. Null when it has not changed. */
export function tellFileChanges(opened: OpenedReview, file: string): string | null {
  const text = codeOf(opened, file);
  if (text === null || text.length <= MAX_CODE) return text;
  return `${text.slice(0, MAX_CODE)}\n... cut, ${text.length - MAX_CODE} more characters`;
}

function codeOf(opened: OpenedReview, file: string): string | null {
  const change = opened.review.diff.nodes.find((node) => node.id === `file:${file}`);
  if (!change) {
    const patch = opened.patchOf(file);
    const status = opened.review.otherFiles.find((item) => item.path === file)?.status;
    return patch === null ? null : `${status} ${file}\n\n${patch || 'same text'}`;
  }
  const { status, before, after } = change;
  const whole = (side: 'base' | 'head', path: string): string => opened.readFile(side, path) ?? '';
  if (!before && after) return `${status} ${after.path}\n\n${whole('head', after.path)}`;
  if (before && !after) return `${status} ${before.path}\n\n${whole('base', before.path)}`;
  if (!before || !after) return null;

  const from = before.path === after.path ? '' : ` from ${before.path}`;
  const lines = change.contentChanged ? opened.diffLines(before.path, after.path) : [];
  const shown = new Set<number>();
  lines.forEach(({ type }, at) => {
    if (type === 'same') return;
    for (let near = at - CONTEXT; near <= at + CONTEXT; near += 1) shown.add(near);
  });
  const text = lines.flatMap(({ type, text: line }, at) =>
    shown.has(at) ? [`${shown.has(at - 1) || at === 0 ? '' : '...\n'}${MARKS[type]}${line}`] : [],
  );
  return [`${status} ${after.path}${from}`, '', ...(text.length ? text : ['same text'])].join('\n');
}

export const tellDraft = (view: DesignView) => ({
  base:
    view.base.type === 'project'
      ? `${view.base.ref} ${view.base.commit.slice(0, 7)}`
      : `new ${view.base.preset} project, layers: ${view.base.layers.join(', ')}`,
  steps: view.operations,
  saved_as_plan: view.savedAs,
  ...dropEmpty({ dropped_steps: view.dropped }),
  ...tellViolations(view.violations, view.config),
});

const tellItem = (item: PlanItem): string =>
  `${item.type} ${'module' in item ? item.module : `${item.from} -> ${item.to}`}`;

export const tellComparison = ({ done, missing, different, extra }: PlanComparison) => ({
  matches: missing.length + different.length + extra.length === 0,
  done: done.map(tellItem),
  ...dropEmpty({
    missing: missing.map(tellItem),
    different: different.map(
      ({ planned, actual }) => `planned: ${tellItem(planned)}; built: ${tellItem(actual)}`,
    ),
    not_in_plan: extra.map(tellItem),
  }),
});

export const tellCheck = ({ config, violations }: WorkingState) => tellViolations(violations, config);
