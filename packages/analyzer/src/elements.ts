import {
  compare,
  elementId,
  linkKey,
  nodeId,
  type Doubt,
  type ElementLink,
  type FileNode,
  type SharedElement,
} from '@archview/core';
import type { FileExports, ImportReference } from './imports.js';

export interface SharedFile {
  /** Null for index files of a folder, which only pass things on. */
  element: Pick<SharedElement, 'id' | 'name' | 'kind' | 'path'> | null;
  /** The folder of the layer, or the layer for files right in it. */
  parent: string;
}

/** Tells which element a file of the shared layer belongs to. Null for files of other layers. */
export function createElementFinder(
  layer: string,
  variantOf: (path: string) => string | undefined,
): (path: string) => SharedFile | null {
  return (path) => {
    if (!path.startsWith(`${layer}/`)) return null;
    const [folder = '', child, ...rest] = path.slice(layer.length + 1).split('/');
    if (child === undefined) return { element: null, parent: nodeId('layer', layer) };
    const parent = nodeId('segment', `${layer}/${folder}`);
    if (rest.length > 0) {
      const place = `${layer}/${folder}/${child}`;
      return { parent, element: { id: elementId(place), name: child, kind: 'folder', path: place } };
    }
    // `storage.web.ts` is the same element as `storage.ts`.
    const main = variantOf(path) ?? path;
    const name = (main.split('/').at(-1) ?? main).replace(/(?:\.d)?\.[^.]+$/, '');
    if (name.split('.')[0] === 'index') return { element: null, parent };
    return { parent, element: { id: elementId(main), name, kind: 'file', path: main } };
  };
}

export interface ElementImport extends Pick<ImportReference, 'names' | 'typeOnly'> {
  /** Path of the file with the import. */
  from: string;
  /** Path of the file that the import leads to. */
  to: string;
}

interface ElementUse {
  /** An element, or a folder of the shared layer when no element can be named. */
  to: string;
  typeOnly: boolean;
}

/** Tells what an import into the shared layer really takes. */
export interface ElementReader {
  /** Whether a file belongs to the layer, but only passes things on. */
  isIndex: (path: string) => boolean;
  /** Null for files outside of the shared layer. */
  reach: (to: string, names: ImportReference['names'], typeOnly: boolean) => ElementUse[] | null;
  /** Elements that an import may use, though its text does not say so. */
  doubts: (
    to: string,
    names: ImportReference['names'],
    typeOnly: boolean,
  ) => (ElementUse & { doubt: Doubt | null })[];
  /** What an index file takes for its own code and does not pass on. */
  ownUse: (
    from: string,
    to: string,
    names: ImportReference['names'],
    typeOnly: boolean,
  ) => ElementUse[];
}

interface ElementInput {
  files: readonly FileNode[];
  imports: Iterable<ElementImport>;
  find: (path: string) => SharedFile | null;
  /** Module of a file, null outside of all layers. */
  moduleOf: (path: string) => string | null;
  exportsOf: (path: string) => FileExports | undefined;
  /** Whether loading a file does something by itself. */
  runsOnLoad: (path: string) => boolean;
  /** Files that an index loads without taking anything: `import './setup'`. */
  loadsOf: (path: string) => readonly string[];
  /** Path of the file that an import leads to, null outside of the graph. */
  resolve: (from: string, specifier: string) => string | null;
}

/** Follows every import into the shared layer to the element behind the index files. */
export function collectElements({
  files,
  imports,
  find,
  moduleOf,
  exportsOf,
  runsOnLoad,
  loadsOf,
  resolve,
}: ElementInput) {
  const elements = new Map<string, SharedElement>();
  for (const file of files) {
    const found = find(file.path);
    if (!found?.element) continue;
    const known = elements.get(found.element.id);
    if (known) {
      known.files.push(file.id);
      known.loc += file.loc;
    } else {
      const { parent, element } = found;
      const own = { parent, loc: file.loc, files: [file.id], description: null };
      elements.set(element.id, { ...element, ...own });
    }
  }

  /** Null when the way is lost: a namespace of a whole folder, or a name that nobody exports. */
  const trace = (path: string, name: string, seen: Set<string>): string | null => {
    const place = find(path);
    if (!place) return null;
    if (place.element) return place.element.id;
    const key = linkKey(path, name);
    if (name === '*' || seen.has(key)) return null;
    seen.add(key);
    const exports = exportsOf(path);
    if (!exports || exports.own.has(name)) return null;
    const passed = exports.passed.get(name);
    if (passed) {
      const next = resolve(path, passed.specifier);
      return next === null ? null : trace(next, passed.name, seen);
    }
    // `export *` leaves the default export out.
    if (name === 'default') return null;
    for (const specifier of exports.stars) {
      const next = resolve(path, specifier);
      const found = next === null ? null : traceStar(next, name, seen);
      if (found !== null) return found;
    }
    return null;
  };
  /** Behind `export *` a name has to be looked for: any of the files may have it. */
  const traceStar = (path: string, name: string, seen: Set<string>): string | null => {
    const element = find(path)?.element;
    if (!element) return trace(path, name, seen);
    return hasExport(path, name, new Set()) ? element.id : null;
  };
  const hasExport = (path: string, name: string, seen: Set<string>): boolean => {
    const exports = exportsOf(path);
    if (!exports || seen.has(path)) return false;
    seen.add(path);
    return (
      exports.own.has(name) ||
      exports.passed.has(name) ||
      exports.stars.some((specifier) => {
        const next = resolve(path, specifier);
        return next !== null && hasExport(next, name, seen);
      })
    );
  };

  /** Elements behind an index file, however deep, and the index files on the way. */
  const behind = (path: string, seen = new Set<string>()): { ids: Set<string>; indexes: Set<string> } => {
    const ids = new Set<string>();
    const exports = exportsOf(path);
    seen.add(path);
    const passed = [...(exports?.passed.values() ?? [])].map((item) => item.specifier);
    for (const specifier of new Set([...passed, ...(exports?.stars ?? [])])) {
      const next = resolve(path, specifier);
      const place = next === null ? null : find(next);
      if (next === null || !place) continue;
      if (place.element) ids.add(place.element.id);
      else if (!seen.has(next)) for (const id of behind(next, seen).ids) ids.add(id);
    }
    return { ids, indexes: seen };
  };
  /** Whether a name that leads to no element is still explained: the index has it by itself. */
  const isExplained = (path: string, name: string, seen = new Set<string>()): boolean => {
    const exports = exportsOf(path);
    if (seen.has(path)) return false;
    seen.add(path);
    // Another layer or a package.
    if (!exports || !find(path)) return true;
    if (exports.own.has(name)) return true;
    const passed = exports.passed.get(name);
    const follow = (specifier: string, inner: string): boolean => {
      const next = resolve(path, specifier);
      return next === null || (inner !== '*' && isExplained(next, inner, seen));
    };
    return passed ? follow(passed.specifier, passed.name) : exports.stars.some((item) => follow(item, name));
  };
  const reach: ElementReader['reach'] = (to, names, typeOnly) => {
    const target = find(to);
    if (!target) return null;
    const wanted = names.length > 0 ? names : [{ name: '*', typeOnly }];
    return wanted.map((item) => ({
      to: trace(to, item.name, new Set()) ?? target.parent,
      typeOnly: typeOnly || item.typeOnly,
    }));
  };
  const runners = new Set(
    [...elements.values()]
      .filter((element) => element.files.some((id) => runsOnLoad(id.slice('file:'.length))))
      .map((element) => element.id),
  );
  const reader: ElementReader = {
    reach,
    isIndex: (path) => find(path)?.element === null,
    doubts: (to, names, typeOnly) => {
      if (find(to)?.element !== null) return [];
      const { ids, indexes } = behind(to);
      const found: ReturnType<ElementReader['doubts']> = [];
      const wanted = names.length > 0 ? names : [{ name: '*', typeOnly }];
      for (const item of wanted) {
        if (trace(to, item.name, new Set()) !== null) continue;
        const doubt = item.name === '*' ? 'whole-folder' : 'lost-name';
        if (doubt === 'lost-name' && isExplained(to, item.name)) continue;
        for (const id of ids) {
          found.push({ to: id, typeOnly: typeOnly || item.typeOnly, doubt });
        }
      }
      if (typeOnly) return found;
      for (const id of ids) {
        if (runners.has(id)) found.push({ to: id, typeOnly: false, doubt: 'runs-on-load' });
      }
      for (const index of indexes) {
        for (const loaded of loadsOf(index)) {
          const place = find(loaded);
          if (place?.element) found.push({ to: place.element.id, typeOnly: false, doubt: null });
        }
      }
      return found;
    },
    ownUse: (from, to, names, typeOnly) => {
      const passed = [...(exportsOf(from)?.passed.values() ?? [])];
      const own = names.filter(
        ({ name }) =>
          !passed.some((item) => item.name === name && resolve(from, item.specifier) === to),
      );
      return own.length > 0 ? (reach(to, own, typeOnly) ?? []) : [];
    },
  };

  const links = new Map<string, ElementLink>();
  for (const { from, to, names, typeOnly } of imports) {
    const target = find(to);
    if (!target) continue;
    const own = find(from);
    const source = own ? (own.element?.id ?? own.parent) : moduleOf(from);
    if (source === null) continue;

    const reached = new Map<string, ElementLink['names']>();
    // Without names only the file itself tells what is used.
    const wanted = names.length > 0 ? names : [{ name: '*', typeOnly }];
    for (const item of wanted) {
      const id = trace(to, item.name, new Set()) ?? target.parent;
      reached.set(id, [...(reached.get(id) ?? []), ...(names.length > 0 ? [item] : [])]);
    }
    for (const [id, found] of reached) {
      // An index and what it passes on are one thing.
      const isInside = own !== null && !own.element && elements.get(id)?.parent === own.parent;
      if (id === source || isInside) continue;
      const onlyTypes = typeOnly || (found.length > 0 && found.every((item) => item.typeOnly));
      const key = linkKey(source, id);
      const link = links.get(key);
      const file = nodeId('file', from);
      if (!link) {
        links.set(key, {
          ...{ from: source, to: id, imports: 1, names: [...found], typeOnly: onlyTypes },
          files: [{ id: file, imports: 1 }],
        });
        continue;
      }
      const user = link.files.find((item) => item.id === file);
      if (user) user.imports += 1;
      else link.files.push({ id: file, imports: 1 });
      link.imports += 1;
      link.typeOnly &&= onlyTypes;
      for (const item of found) {
        const same = link.names.find((other) => other.name === item.name);
        if (same) same.typeOnly &&= item.typeOnly;
        else link.names.push({ ...item });
      }
    }
  }
  for (const link of links.values()) {
    link.names.sort((a, b) => compare(a.name, b.name));
    link.files.sort((a, b) => compare(a.id, b.id));
  }
  return {
    reader,
    elements: [...elements.values()].sort((a, b) => compare(a.path, b.path)),
    elementLinks: [...links.values()].sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to)),
  };
}
