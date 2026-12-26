import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { compare, nodeId, type Entry, type Exclusion, type Usage } from '@archview/core';
import type { ElementReader } from './elements.js';
import { parseImports, type ImportReference, type Pattern } from './imports.js';
import { isObject, readJsonObject } from './json.js';
import type { Resolution } from './resolve.js';
import { isSourceFile, isTestFile } from './walk.js';

/** What a file of the graph has that the edges do not tell. */
export interface FileUsage {
  path: string;
  /** Null outside of all layers. */
  parent: string | null;
  imports: { to: string; names: ImportReference['names']; typeOnly: boolean; isPassedOn: boolean }[];
  patterns: Pattern[];
}

interface UsageInput {
  root: string;
  files: readonly FileUsage[];
  tests: readonly string[];
  excluded: readonly Exclusion[];
  /** Folders with a package.json; '' is the root. */
  packages: Iterable<string>;
  /** Path of the top layer, when it is what starts the application. */
  topLayer: string | null;
  /** Files and folders from architecture.yaml. */
  entries: readonly string[];
  resolveImport: (from: string, specifier: string) => Resolution;
  reader: ElementReader | null;
}

/** Tools that only run tests; what they load is no part of the application. */
const TEST_TOOL = /^(?:jest|vitest|playwright|cypress|karma)\b/;
/** Files that name paths without using them. */
const NOT_A_USE = /^(?:[tj]sconfig\b.*|eslint\..*|steiger\..*|prettier\..*|knip\..*|.*-lock\..*|\..*)$/;
const TEXT_FILE = /\.(?:json|jsonc|html|ya?ml|toml)$/;
const PATH_IN_TEXT = /(?:[\w@.()[\]+-]+\/)+[\w@.()[\]+-]+(?!\/?\*|[\w/])/g;
const SCRIPT_IN_HTML = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/g;

function* sourceFiles(root: string, { path, type }: Exclusion): Generator<string> {
  if (type === 'file') {
    if (isSourceFile(path)) yield path;
    return;
  }
  const entries = readdirSync(join(root, path), { withFileTypes: true });
  for (const entry of entries.sort((a, b) => compare(a.name, b.name))) {
    const inner = `${path}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') yield* sourceFiles(root, { ...{ path: inner, type }, source: 'default', pattern: '' });
    } else if (entry.isFile() && isSourceFile(inner)) yield inner;
  }
}

/** Collects who uses the code from outside of the layers, and where it cannot be known. */
export function collectUsage(input: UsageInput): Usage {
  const { root, files, tests, excluded, packages, topLayer, resolveImport, reader } = input;
  const known = new Set(files.map((file) => file.path));
  const idOf = (path: string): string => nodeId('file', path);
  const entries = new Map<string, Entry>();
  const starts = new Set<string>();
  const outside = new Map<string, Usage['outside'][number]>();
  const links = new Map<string, Usage['links'][number]>();
  const untraced: Usage['untraced'] = [];

  const addEntry = (source: Entry['source'], path: string): void => {
    entries.set(`${source} ${path}`, { source, path });
  };
  const addLink = (link: Usage['links'][number]): void => {
    const key = `${link.from}\n${link.to}\n${link.doubt}`;
    const same = links.get(key);
    if (same) same.typeOnly &&= link.typeOnly;
    else links.set(key, link);
  };
  const addPatterns = (path: string, patterns: readonly Pattern[]): void => {
    for (const { prefix, line, text } of patterns) {
      const isRelative = /^\.{1,2}\//.test(prefix);
      const alias = /^(?:[@~#][^/]*)?\/(.+)$/.exec(prefix);
      // Nothing is known about the place, not even the folder.
      if (prefix === '' || /^\.{1,2}\/?$/.test(prefix)) {
        untraced.push({ path, line, text });
        continue;
      }
      const start = isRelative
        ? join(dirname(path), prefix).replaceAll('\\', '/')
        : alias && `/${alias[1]}`;
      if (!start) continue;
      for (const file of known) {
        const isMatch = isRelative ? file.startsWith(start) : `/${file}`.includes(start);
        if (isMatch && file !== path) {
          addLink({ from: idOf(path), to: idOf(file), typeOnly: false, doubt: 'pattern' });
        }
      }
    }
  };
  /** Links of a file that is not in any layer, down to the exact elements. */
  const addImport = (from: string, to: string, names: ImportReference['names'], typeOnly: boolean) => {
    const exact = reader?.reach(to, names, typeOnly);
    if (exact) for (const link of exact) addLink({ ...link, from: idOf(from), doubt: null });
    else addLink({ from: idOf(from), to: idOf(to), typeOnly, doubt: null });
    for (const link of reader?.doubts(to, names, typeOnly) ?? []) {
      addLink({ ...link, from: idOf(from) });
    }
  };

  for (const { path, parent, imports, patterns } of files) {
    addPatterns(path, patterns);
    if (parent === null) {
      const name = path.split('/').at(-1) ?? path;
      outside.set(path, { id: idOf(path), kind: TEST_TOOL.test(name) ? 'test' : 'code' });
    }
    for (const { to, names, typeOnly, isPassedOn } of imports) {
      if (reader?.isIndex(path)) {
        // What an index only passes on is used by those who import it from there.
        if (isPassedOn) continue;
        for (const link of reader.ownUse(path, to, names, typeOnly)) {
          addLink({ ...link, from: idOf(path), doubt: null });
        }
      } else if (parent === null) addImport(path, to, names, typeOnly);
      else {
        for (const link of reader?.doubts(to, names, typeOnly) ?? []) {
          addLink({ ...link, from: idOf(path) });
        }
      }
    }
  }

  const readOutside = (path: string, kind: 'code' | 'test'): void => {
    const { imports, patterns } = parseImports(path, readFileSync(join(root, path), 'utf8'));
    outside.set(path, { id: idOf(path), kind });
    if (kind === 'code') addPatterns(path, patterns);
    for (const { specifier, names, typeOnly } of imports) {
      if (specifier === null) continue;
      const target = resolveImport(path, specifier);
      if (target.type !== 'file') continue;
      if (known.has(target.path)) addImport(path, target.path, names, typeOnly);
      else if (target.path !== path) {
        // Between two files outside of the graph; it matters when only one of them is a start.
        addLink({ from: idOf(path), to: idOf(target.path), typeOnly, doubt: null });
      }
    }
  };
  for (const path of tests) readOutside(path, 'test');
  for (const item of excluded) {
    if (item.source !== 'expo-router' && item.source !== 'archviewignore') continue;
    for (const path of sourceFiles(root, item)) {
      if (isTestFile(path)) {
        readOutside(path, 'test');
        continue;
      }
      readOutside(path, 'code');
      if (item.source === 'expo-router') starts.add(idOf(path));
    }
    if (item.source === 'expo-router') addEntry('expo-router', item.path);
  }

  if (topLayer !== null) addEntry('layer', topLayer);
  for (const entry of input.entries) {
    const own = [...known, ...outside.keys()].filter(
      (path) => path === entry || path.startsWith(`${entry}/`),
    );
    if (own.length > 0) addEntry('entries', entry);
    for (const path of own) starts.add(idOf(path));
  }

  /** The file of the graph that a path in a config means. */
  const findFile = (folder: string, path: string): string | null => {
    const clean = join(folder, path.replace(/^[/.]+\//, '').replace(/^\//, '')).replaceAll('\\', '/');
    if (known.has(clean)) return clean;
    const target = resolveImport('package.json', `./${clean}`);
    return target.type === 'file' && known.has(target.path) ? target.path : null;
  };
  const addStart = (source: Entry['source'], folder: string, path: unknown): void => {
    const file = typeof path === 'string' ? findFile(folder, path) : null;
    if (file === null) return;
    addEntry(source, file);
    starts.add(idOf(file));
  };
  for (const folder of packages) {
    if (!existsSync(join(root, folder))) continue;
    for (const entry of readdirSync(join(root, folder), { withFileTypes: true })) {
      const { name } = entry;
      const isText = TEXT_FILE.test(name);
      if (!entry.isFile() || NOT_A_USE.test(name) || (!isText && !isSourceFile(name))) continue;
      const path = folder === '' ? name : `${folder}/${name}`;
      const text = readFileSync(join(root, path), 'utf8');
      if (name === 'package.json') {
        let manifest: unknown = null;
        try {
          manifest = readJsonObject(join(root, path));
        } catch {
          // The walk has already reported it.
        }
        if (isObject(manifest)) addStart('package.json', folder, manifest['main']);
      }
      if (name === 'index.html') {
        for (const [, script] of text.matchAll(SCRIPT_IN_HTML)) addStart('index.html', folder, script);
      }
      for (const [mention] of text.matchAll(PATH_IN_TEXT)) {
        const file = findFile(folder, mention.replace(/^.*<rootDir>\//, ''));
        if (file === null || file === path || starts.has(idOf(file))) continue;
        if (!outside.has(path)) {
          outside.set(path, { id: idOf(path), kind: TEST_TOOL.test(name) ? 'test' : 'code' });
        }
        addImport(path, file, [], false);
      }
    }
  }

  return {
    entries: [...entries.values()],
    starts: [...starts].sort(compare),
    outside: [...outside.values()].sort((a, b) => compare(a.id, b.id)),
    links: [...links.values()].sort(
      (a, b) =>
        compare(a.from, b.from) || compare(a.to, b.to) || compare(a.doubt ?? '', b.doubt ?? ''),
    ),
    untraced: untraced.sort((a, b) => compare(a.path, b.path) || a.line - b.line),
  };
}
