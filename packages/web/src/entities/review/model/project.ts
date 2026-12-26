import type { Description, NodeChange, SharedElement } from '@archview/core';
import type { ReviewData } from '@archview/server';
import type { Status } from '@/shared/scene';
import { collectDeadEnds, type DeadEnds } from './deadEnds';
import { describeProblems, type Problem } from './problems';

/** Both versions of the project as one tree: what is gone stays in it with a status. */
export interface ProjectFile {
  id: string;
  name: string;
  path: string;
  /** Path without the source root: `features/share/ui/Button.tsx`. */
  short: string;
  /** Null for files outside of all layers. */
  module: string | null;
  /** Path inside the module. */
  inner: string;
  status: Status | null;
  contentChanged: boolean;
  before: number;
  after: number;
  oldPath: string | null;
  similarity: number | null;
}

export interface Part {
  id: string;
  name: string;
  before: number;
  after: number;
  status: Status | null;
}

export interface ProjectModule {
  id: string;
  name: string;
  short: string;
  layer: string;
  status: Status | null;
  before: number;
  after: number;
  /** Segments, and one more part for files next to them. */
  parts: Part[];
  /** Short path of the old place. */
  movedFrom: { short: string; layer: string } | null;
  similarity: number | null;
  tests: { files: number; loc: number };
  /** Null when there is no README. Undefined when that is unknown, as for a removed module. */
  description: Description | null | undefined;
  /** Only when the branch changes it. */
  oldDescription: Description | null | undefined;
}

/** A direct child of a folder in the shared layer: a component, a service or a single file. */
export interface ProjectElement {
  id: string;
  name: string;
  short: string;
  kind: SharedElement['kind'];
  /** The folder of the shared layer that holds it. */
  module: string;
  status: Status | null;
  before: number;
  after: number;
  /** Short path of the old place. */
  movedFrom: string | null;
  /** Ids of its files, also of those that the branch has removed. */
  files: string[];
  description: Description | null | undefined;
  oldDescription: Description | null | undefined;
}

/** What code of a module takes from an element, or from its folder when that is unknown. */
export interface ElementLink extends ProjectLink {
  names: string[];
}

export interface ProjectLayer {
  id: string;
  name: string;
  /** One block on top of the trunk: a top layer without slices. */
  isCore: boolean;
  modules: ProjectModule[];
}

export interface ProjectLink {
  id: string;
  from: string;
  to: string;
  before: number;
  after: number;
  status: 'added' | 'removed' | null;
  /** Rules that this link breaks, accepted exceptions not included. */
  problems: Problem[];
}

export interface Project {
  data: ReviewData;
  name: string;
  layers: ProjectLayer[];
  modules: ReadonlyMap<string, ProjectModule>;
  files: ReadonlyMap<string, ProjectFile>;
  /** Files that belong to no layer, such as configs. */
  outside: ProjectFile[];
  moduleLinks: ProjectLink[];
  fileLinks: ProjectLink[];
  elements: ReadonlyMap<string, ProjectElement>;
  /** Ends are elements, or modules where there is no element. */
  elementLinks: ElementLink[];
  /** The same for single files: which of them takes the element. */
  elementUses: ProjectLink[];
  problems: Problem[];
  dead: DeadEnds;
  /** Module that stands for a container or a file; null outside of the layers. */
  moduleOf: (id: string) => string | null;
}

/** Other modules that use an element; links that the branch has removed do not count. */
export function usersOf({ elementLinks, elements }: Project, id: string): string[] {
  const users = elementLinks
    .filter((link) => link.to === id && link.status !== 'removed')
    .map((link) => elements.get(link.from)?.module ?? link.from);
  const own = elements.get(id)?.module;
  return [...new Set(users)].filter((user) => user !== own);
}

/** Usual order of segments, the lowest slab first; others follow by name. */
const PART_ORDER = ['ui', 'model', 'api', 'lib', 'config'];
const partRank = ({ name }: Pick<Part, 'name'>): number => {
  const at = PART_ORDER.indexOf(name);
  return at === -1 ? PART_ORDER.length : at;
};

export const linkId = (from: string, to: string): string => `${from}\n${to}`;
const lastPart = (path: string): string => path.split('/').at(-1) ?? path;
const pathOf = (id: string): string => id.replace(/^\w+:/, '');

interface Entry {
  id: string;
  kind: NodeChange['kind'];
  path: string;
  before: number;
  after: number;
  change: NodeChange | null;
  tests: { files: number; loc: number };
  description?: Description | null | undefined;
}

/** Nodes of head and nodes that only base has. */
function collectEntries({ review }: ReviewData): Entry[] {
  const changes = new Map(review.diff.nodes.map((change) => [change.id, change]));
  const entries = review.diff.head.nodes.map((node): Entry => {
    const change = changes.get(node.id) ?? null;
    return {
      ...{ id: node.id, kind: node.kind, path: node.path, change },
      before: change ? (change.before?.loc ?? 0) : node.loc,
      after: node.loc,
      ...(node.kind === 'file'
        ? { tests: { files: 0, loc: 0 } }
        : { tests: node.tests, description: node.description }),
    };
  });
  for (const change of review.diff.nodes) {
    if (change.status !== 'removed' || !change.before) continue;
    const { id, kind, before } = change;
    entries.push({
      ...{ id, kind, path: before.path, change },
      ...{ before: before.loc, after: 0, tests: { files: 0, loc: 0 } },
    });
  }
  return entries;
}

/** A moved node that also has other content is shown as moved; its parts show the change. */
const partStatus = (change: NodeChange | null): Status | null => {
  if (!change) return null;
  if (change.status !== 'moved') return change.status;
  return change.contentChanged ? 'changed' : null;
};

function mergeLinks(
  links: Iterable<ProjectLink>,
  rename: (id: string) => string | null,
): ProjectLink[] {
  const merged = new Map<string, ProjectLink>();
  for (const link of links) {
    const from = rename(link.from);
    const to = rename(link.to);
    if (from === null || to === null || from === to) continue;
    const id = linkId(from, to);
    const known = merged.get(id);
    const before = link.before + (known?.before ?? 0);
    const after = link.after + (known?.after ?? 0);
    merged.set(id, {
      ...{ id, from, to, before, after },
      status: before === 0 ? 'added' : after === 0 ? 'removed' : null,
      problems: [...(known?.problems ?? []), ...link.problems],
    });
  }
  return [...merged.values()];
}

function collectElements(
  { review }: ReviewData,
  oldDescriptions: ReadonlyMap<string, Description | null>,
  shorten: (path: string) => string,
  moduleOf: (id: string) => string | null,
): Map<string, ProjectElement> {
  const { head, elements: changes } = review.diff;
  const byId = new Map(changes.map((change) => [change.id, change]));
  const gone = changes.flatMap(({ status, before }) =>
    status === 'removed' && before ? [before] : [],
  );
  const result = new Map<string, ProjectElement>();
  for (const element of [...head.elements, ...gone]) {
    const { id, name, path, kind, parent, loc } = element;
    const module = moduleOf(parent);
    if (module === null) continue;
    const change = byId.get(id);
    const old = change?.before;
    const isGone = change?.status === 'removed';
    result.set(id, {
      ...{ id, name, kind, module, short: shorten(path), status: change?.status ?? null },
      before: change ? (old?.loc ?? 0) : loc,
      after: isGone ? 0 : loc,
      movedFrom: change?.status === 'moved' && old ? shorten(old.path) : null,
      files: [...new Set([...element.files, ...(change?.status === 'changed' ? (old?.files ?? []) : [])])],
      description: isGone ? undefined : element.description,
      oldDescription: oldDescriptions.get(id),
    });
  }
  return result;
}

function collectElementLinks(
  { review }: ReviewData,
  elements: ReadonlyMap<string, ProjectElement>,
  moduleOf: (id: string) => string | null,
  { fileLinks, moduleLinks }: Pick<Project, 'fileLinks' | 'moduleLinks'>,
): ElementLink[] {
  const { head, elementLinks: changes } = review.diff;
  const shared = new Set([...elements.values()].map((element) => element.module));
  const placeOf = (id: string): string | null => (elements.has(id) ? id : moduleOf(id));
  const links = new Map<string, ElementLink>();
  const add = (from: string, to: string, link: Omit<ElementLink, 'id' | 'from' | 'to'>): void => {
    const [start, end] = [placeOf(from), placeOf(to)];
    if (start === null || end === null || start === end) return;
    const id = linkId(start, end);
    links.set(id, { ...link, id, from: start, to: end });
  };
  const statuses = new Map(changes.map(({ from, to, status }) => [linkId(from, to), status]));
  const namesOf = (names: { name: string }[]): string[] => names.map(({ name }) => name);
  for (const { from, to, imports, names } of head.elementLinks) {
    const status = statuses.get(linkId(from, to)) === 'added' ? 'added' : null;
    const before = status === null ? imports : 0;
    add(from, to, { before, after: imports, status, problems: [], names: namesOf(names) });
  }
  for (const { from, to, status, link } of changes) {
    if (status !== 'removed') continue;
    const names = namesOf(link.names);
    add(from, to, { before: link.imports, after: 0, status, problems: [], names });
  }

  // A problem belongs to the exact link when the files tell it, otherwise to the whole folder.
  const ownerOf = new Map(
    [...elements.values()].flatMap(({ id, files }) => files.map((file) => [file, id] as const)),
  );
  const blame = (from: string, to: string, link: ProjectLink): void => {
    const id = linkId(from, to);
    const known = links.get(id) ?? { ...link, id, from, to, problems: [], names: [] };
    links.set(id, { ...known, problems: [...new Set([...known.problems, ...link.problems])] });
  };
  const told = new Set<Problem>();
  for (const link of fileLinks) {
    if (link.problems.length === 0) continue;
    const from = ownerOf.get(link.from) ?? moduleOf(link.from);
    const to = ownerOf.get(link.to) ?? moduleOf(link.to);
    if (from === null || to === null || from === to) continue;
    if (!shared.has(moduleOf(link.from) ?? '') && !shared.has(moduleOf(link.to) ?? '')) continue;
    blame(from, to, link);
    for (const problem of link.problems) told.add(problem);
  }
  for (const link of moduleLinks) {
    if (!shared.has(link.from) && !shared.has(link.to)) continue;
    const problems = link.problems.filter((problem) => !told.has(problem));
    if (problems.length === 0) continue;
    // A planned link has no files, but it may name the element.
    const planned = [...links.values()].filter(
      ({ from, to, status }) =>
        from === link.from && status === 'added' && elements.get(to)?.module === link.to,
    );
    if (planned.length === 0) blame(link.from, link.to, { ...link, problems });
    for (const { from, to } of planned) blame(from, to, { ...link, problems });
  }
  return [...links.values()];
}

function collectElementUses(
  { review }: ReviewData,
  elements: ReadonlyMap<string, ProjectElement>,
  files: ReadonlyMap<string, ProjectFile>,
  fileLinks: readonly ProjectLink[],
): ProjectLink[] {
  const { head, elementUses: changes } = review.diff;
  const added = new Set(
    changes.flatMap(({ from, to, status }) => (status === 'added' ? [linkId(from, to)] : [])),
  );
  const uses = head.elementLinks.flatMap((link) =>
    link.files.map(({ id: from, imports }): ProjectLink => {
      const id = linkId(from, link.to);
      const isNew = added.has(id);
      return {
        ...{ id, from, to: link.to, before: isNew ? 0 : imports, after: imports },
        ...{ status: isNew ? 'added' : null, problems: [] },
      };
    }),
  );
  for (const { from, to, status, imports } of changes) {
    if (status !== 'removed') continue;
    const id = linkId(from, to);
    uses.push({ id, from, to, before: imports, after: 0, status, problems: [] });
  }
  // An import breaks a rule as a whole, so all that it takes from the folder is marked.
  const ownerOf = new Map(
    [...elements.values()].flatMap((element) => element.files.map((file) => [file, element.id])),
  );
  for (const { from, to, problems } of fileLinks) {
    if (problems.length === 0) continue;
    const owner = ownerOf.get(to);
    const module = files.get(to)?.module;
    for (const use of uses) {
      const isThis =
        owner === undefined
          ? (elements.get(use.to)?.module ?? use.to) === module
          : use.to === owner;
      if (use.from === from && isThis) use.problems.push(...problems);
    }
  }
  return uses;
}

export function buildProject(data: ReviewData): Project {
  const { diff } = data.review;
  const entries = collectEntries(data);
  const root = diff.head.project.sourceRoot;
  const prefix = root === null || root === '.' ? '' : `${root}/`;
  const shorten = (path: string): string =>
    path.startsWith(prefix) ? path.slice(prefix.length) : path;

  const ofKind = (kind: Entry['kind']): Entry[] => entries.filter((entry) => entry.kind === kind);
  const slices = ofKind('slice');
  const isInside = (path: string, folder: string): boolean => path.startsWith(`${folder}/`);
  const layerEntries = ofKind('layer').sort(
    (a, b) => data.layers.indexOf(lastPart(a.path)) - data.layers.indexOf(lastPart(b.path)),
  );
  const isSliced = (layer: Entry): boolean =>
    slices.some((slice) => isInside(slice.path, layer.path));
  const [first] = layerEntries;
  const core =
    first && lastPart(first.path) === data.layers[0] && !isSliced(first) ? first : null;

  /** The deepest container that is a module, for any path; the layer when there is none. */
  const moduleIds = new Set<string>();
  const moduleEntries = new Map<string, Entry>();
  for (const layer of layerEntries) {
    const own =
      layer === core
        ? [layer]
        : entries.filter(
            ({ kind, path }) =>
              kind === (isSliced(layer) ? 'slice' : 'segment') && isInside(path, layer.path),
          );
    for (const entry of own) {
      moduleIds.add(entry.id);
      moduleEntries.set(entry.id, entry);
    }
  }
  const findModule = (path: string): string | null => {
    const layer = layerEntries.find((entry) => isInside(path, entry.path) || path === entry.path);
    if (!layer) return null;
    for (const entry of moduleEntries.values()) {
      if (path === entry.path || isInside(path, entry.path)) return entry.id;
    }
    // Files right in the folder of a layer: the layer stands for them, as in the roll-ups.
    if (!moduleEntries.has(layer.id)) moduleEntries.set(layer.id, layer);
    return layer.id;
  };

  const files = new Map<string, ProjectFile>();
  for (const { id, path, before, after, change } of ofKind('file')) {
    const module = findModule(path);
    const folder = module === null ? '' : `${pathOf(module)}/`;
    files.set(id, {
      ...{ id, path, module, before, after },
      name: lastPart(path),
      short: shorten(path),
      inner: path.slice(folder.length),
      status: change?.status ?? null,
      contentChanged: change?.contentChanged ?? false,
      oldPath: change?.status === 'moved' ? (change.before?.path ?? null) : null,
      similarity: change?.similarity ?? null,
    });
  }

  const segments = ofKind('segment');
  const layerOf = (path: string): string => {
    const folder = shorten(path).split('/')[0] ?? '';
    return `layer:${prefix}${folder}`;
  };
  const oldDescriptions = new Map(diff.descriptions.map(({ id, before }) => [id, before]));
  const modules = new Map<string, ProjectModule>();
  for (const { id, kind, path, before, after, change, tests, description } of moduleEntries.values()) {
    const isLooseLayer = kind === 'layer' && core?.id !== id;
    const own = [...files.values()].filter((file) => file.module === id);
    const parts: Part[] =
      kind === 'segment' || isLooseLayer
        ? []
        : segments
            .filter((segment) => isInside(segment.path, path))
            .map((segment) => ({
              id: segment.id,
              name: lastPart(segment.path),
              before: segment.before,
              after: segment.after,
              status: partStatus(segment.change),
            }))
            .sort((a, b) => partRank(a) - partRank(b) || (a.name < b.name ? -1 : 1));

    // What no segment holds: index files, or everything when there are no segments.
    const sum = (side: 'before' | 'after', of: { before: number; after: number }[]): number =>
      of.reduce((total, item) => total + item[side], 0);
    const total = isLooseLayer
      ? { before: sum('before', own), after: sum('after', own) }
      : { before, after };
    const rest = {
      before: total.before - sum('before', parts),
      after: total.after - sum('after', parts),
    };
    const loose = own.filter((file) => parts.length === 0 || !file.inner.includes('/'));
    if (rest.before > 0 || rest.after > 0 || parts.length === 0) {
      const [only] = loose;
      const isChanged = loose.some((file) => file.contentChanged || file.status === 'removed');
      parts.push({
        id: kind === 'segment' ? id : `rest:${id}`,
        name: kind === 'segment' ? lastPart(path) : loose.length === 1 && only ? only.name : 'файли',
        ...rest,
        status:
          rest.before === 0 && rest.after > 0
            ? 'added'
            : rest.after === 0 && rest.before > 0
              ? 'removed'
              : isChanged
                ? 'changed'
                : null,
      });
    }

    const looseStatus = parts.some((part) => part.status !== null) ? 'changed' : null;
    const old = change?.status === 'moved' ? change.before?.path : undefined;
    modules.set(id, {
      ...{ id, parts, ...total },
      name: lastPart(path),
      short: shorten(path),
      layer: layerOf(path),
      status: isLooseLayer ? looseStatus : (change?.status ?? null),
      movedFrom: old === undefined ? null : { short: shorten(old), layer: layerOf(old) },
      similarity: change?.similarity ?? null,
      ...{ tests, description, oldDescription: oldDescriptions.get(id) },
    });
  }

  const problems = describeProblems(data, (id) => findModule(pathOf(id)));
  const active = problems.filter((problem) => problem.exception === null);
  const byLink = new Map<string, Problem[]>();
  for (const problem of active) {
    for (const [from, to] of problem.links) {
      const id = linkId(from, to);
      byLink.set(id, [...(byLink.get(id) ?? []), problem]);
    }
  }

  const edgeChanges = new Map(
    diff.edges.files.map((change) => [linkId(change.from, change.to), change]),
  );
  const allEdges = [
    ...diff.head.edges.map(({ from, to, imports }) => {
      const change = edgeChanges.get(linkId(from, to));
      return { from, to, after: imports, before: change ? (change.before?.imports ?? 0) : imports };
    }),
    ...diff.edges.files
      .filter((change) => change.status === 'removed')
      .map(({ from, to, before }) => ({ from, to, after: 0, before: before?.imports ?? 0 })),
  ];
  const fileLinks = mergeLinks(
    allEdges.map((edge) => {
      const id = linkId(edge.from, edge.to);
      return { ...edge, id, status: null, problems: byLink.get(id) ?? [] };
    }),
    (id) => id,
  );
  const moduleOf = (id: string): string | null =>
    files.get(id)?.module ?? findModule(pathOf(id));
  const moduleLinks = mergeLinks(fileLinks, moduleOf).map((link) => {
    // Cycles between modules are found between modules, not between files.
    const own = byLink.get(link.id)?.filter((problem) => !link.problems.includes(problem)) ?? [];
    return { ...link, problems: [...link.problems, ...own] };
  });

  const elements = collectElements(data, oldDescriptions, shorten, moduleOf);
  const elementLinks = collectElementLinks(data, elements, moduleOf, { fileLinks, moduleLinks });
  const elementUses = collectElementUses(data, elements, files, fileLinks);

  const layers = layerEntries.map((layer): ProjectLayer => ({
    id: layer.id,
    name: lastPart(layer.path),
    isCore: layer === core,
    modules: [...modules.values()]
      .filter((module) => module.layer === layer.id)
      .sort((a, b) => (a.short < b.short ? -1 : 1)),
  }));

  // A folder of the shared layer is counted by its elements.
  const folders = new Set([...elements.values()].map((element) => element.module));
  const uses = new Map<string, Set<string>>();
  for (const { from, to, status } of [...moduleLinks, ...elementLinks]) {
    if (status !== 'removed' && !folders.has(to)) uses.set(from, (uses.get(from) ?? new Set()).add(to));
  }
  const dead = collectDeadEnds({
    ...{ data, modules, elements, files, shorten },
    countUses: (id) => uses.get(id)?.size ?? 0,
  });

  return {
    ...{ data, layers, modules, files, moduleLinks, fileLinks, problems, dead, moduleOf },
    ...{ elements, elementLinks, elementUses },
    name: diff.head.project.name,
    outside: [...files.values()].filter((file) => file.module === null),
  };
}
