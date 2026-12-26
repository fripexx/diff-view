import { readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import {
  buildGraph,
  compare,
  nodeId,
  type Description,
  type External,
  type FileImport,
  type FileNode,
  type Graph,
  type GraphInput,
  type Platform,
  type SkippedImport,
  type UnresolvedImport,
} from '@archview/core';
import { collectElements, createElementFinder, type ElementImport } from './elements.js';
import { countLines, parseImports, type FileExports } from './imports.js';
import { readJsonObject } from './json.js';
import { PLATFORMS } from './lookup.js';
import { containersOf, findSourceRoot, fsdPreset, type ArchitecturePreset } from './preset.js';
import { firstParagraph, hashOf } from './readme.js';
import { createResolver } from './resolve.js';
import { collectUsage, type FileUsage } from './usage.js';
import { isSourceFile, isTestFile, walk } from './walk.js';

const PLATFORM_FILE = /^(.*)\.(ios|android|native|web)\.[^./]+$/;

type Variant = Pick<FileNode, 'platform' | 'variantOf'>;

/** Links platform files to the file that imports of the same module resolve to. */
function findVariants(files: string[]): Map<string, Variant> {
  const plain = new Map<string, string>();
  const groups = new Map<string, { path: string; platform: Platform }[]>();
  for (const path of files) {
    const [, stem, platform] = PLATFORM_FILE.exec(path) ?? [];
    if (stem === undefined) {
      plain.set(path.replace(/(?:\.d)?\.[^./]+$/, ''), path);
    } else {
      const group = groups.get(stem) ?? [];
      group.push({ path, platform: platform as Platform });
      groups.set(stem, group);
    }
  }

  const variants = new Map<string, Variant>();
  for (const [stem, group] of groups) {
    group.sort((a, b) => PLATFORMS.indexOf(a.platform) - PLATFORMS.indexOf(b.platform));
    const primary = plain.get(stem) ?? group[0]?.path;
    for (const { path, platform } of group) {
      const replaces = primary !== undefined && primary !== path;
      variants.set(path, {
        platform,
        ...(replaces ? { variantOf: nodeId('file', primary) } : {}),
      });
    }
  }
  return variants;
}

/**
 * README beside the index of a folder, or the only one deeper inside. Several of them describe
 * parts, and choosing one would be a guess.
 */
function describeFolder(
  root: string,
  folder: string,
  readmes: readonly string[],
  lookDeeper = true,
): Description | null {
  const inside = readmes.filter((path) => path.startsWith(`${folder}/`));
  const own = inside.find((path) => !path.slice(folder.length + 1).includes('/'));
  const read = (path: string, source: Description['source']): Description | null => {
    const text = firstParagraph(readFileSync(join(root, path), 'utf8'));
    return text === null ? null : { text, source, path };
  };
  if (own !== undefined) return read(own, 'readme');
  const [only, ...others] = inside;
  return lookDeeper && only !== undefined && others.length === 0 ? read(only, 'nested') : null;
}

export interface ScanOptions {
  preset?: ArchitecturePreset;
  /** Used when package.json has no name; the folder name by default. */
  fallbackName?: string;
  /** Take exclusions from this folder instead, to compare two versions by the same rules. */
  exclusionsFrom?: string;
  /** Files and folders that start the application, besides those that are recognised. */
  entries?: readonly string[];
}

function projectName(root: string, fallback: string): string {
  try {
    const name = readJsonObject(join(root, 'package.json'))?.['name'];
    if (typeof name === 'string' && name !== '') return name;
  } catch {
    // The walk has already reported the broken package.json.
  }
  return fallback || 'project';
}

export interface ImportSite {
  /** Path of the imported file. */
  to: string;
  specifier: string;
  line: number;
  endLine: number;
}

/** Where a file imports other files of the project. */
export function importSites(root: string, file: string, source: string): ImportSite[] {
  const resolveImport = createResolver({ root, isDeclared: () => false, onWarning: () => {} });
  return parseImports(file, source).imports.flatMap(({ specifier, line, endLine }) => {
    const target = specifier === null ? null : resolveImport(file, specifier);
    if (specifier === null || target?.type !== 'file') return [];
    return [{ to: target.path, specifier, line, endLine }];
  });
}

/** Scans a folder. Only reads: nothing is ever written or run there. */
export function scan(
  path: string,
  { preset = fsdPreset, fallbackName, exclusionsFrom, entries = [] }: ScanOptions = {},
): Graph {
  const root = resolve(path);
  if (!statSync(root).isDirectory()) throw new Error(`Not a directory: ${root}`);

  const { files: paths, tests: testPaths, readmes, excluded, manifests, warnings } = walk(
    root,
    exclusionsFrom === undefined ? root : resolve(exclusionsFrom),
  );
  const sourceRoot = findSourceRoot(preset, paths);
  const known = new Set(paths);
  const variants = findVariants(paths);

  const prefix = sourceRoot === null || sourceRoot === '.' ? '' : `${sourceRoot}/`;
  const [top] = preset.layers;
  const shared = preset.layers.find((layer) => layer.isShared);
  const isModule = (kind: GraphInput['containers'][number]['kind'], folder: string): boolean => {
    const layer = folder.slice(prefix.length).split('/')[0];
    if (top?.sliced === false && layer === top.name) return kind === 'layer';
    return kind === 'slice' || (kind === 'segment' && preset.layers.some((item) => item.name === layer && !item.sliced));
  };

  const containers = new Map<string, GraphInput['containers'][number]>();
  const parentOf = (file: string): string | null => {
    let parent: string | null = null;
    for (const { kind, name, path: folder } of containersOf(preset, sourceRoot, file)) {
      const id = nodeId(kind, folder);
      if (!containers.has(id)) {
        // In the shared layer a README deeper inside belongs to one of the elements.
        const lookDeeper = !shared || !folder.startsWith(`${prefix}${shared.name}/`);
        containers.set(id, {
          ...{ id, kind, name, parent, path: folder },
          ...(isModule(kind, folder)
            ? { description: describeFolder(root, folder, readmes, lookDeeper) }
            : {}),
        });
      }
      parent = id;
    }
    return parent;
  };

  /** Looks through the package.json files from the importing file up to the root. */
  const isDeclared = (from: string, name: string): boolean => {
    let folder = from;
    do {
      folder = dirname(folder);
      if (manifests.get(folder === '.' ? '' : folder)?.has(name)) return true;
    } while (folder !== '.');
    return false;
  };
  const resolveImport = createResolver({
    root,
    isDeclared,
    onWarning: (file, message) => warnings.push({ path: file, message }),
  });

  /** The same container that stands for a module in the roll-ups. */
  const moduleIdOf = (path: string): string | null => {
    const [outermost, second] = containersOf(preset, sourceRoot, path);
    const place = second ?? outermost;
    return place ? nodeId(place.kind, place.path) : null;
  };
  const findShared =
    shared && sourceRoot !== null
      ? createElementFinder(`${prefix}${shared.name}`, (path) =>
          variants.get(path)?.variantOf?.slice('file:'.length),
        )
      : null;
  const sharedImports: ElementImport[] = [];
  const sharedExports = new Map<string, FileExports>();
  const runners = new Set<string>();
  const usages: FileUsage[] = [];

  const files: FileNode[] = [];
  const imports: FileImport[] = [];
  const externals = new Map<string, External>();
  const unresolved: UnresolvedImport[] = [];
  const skippedImports: SkippedImport[] = [];

  const addExternal = (
    from: string,
    { name, kind }: Pick<External, 'name' | 'kind'>,
    declared: boolean,
    typeOnly: boolean,
  ): void => {
    const external = externals.get(name);
    if (!external) {
      externals.set(name, { name, kind, declared, imports: 1, typeOnly, importedBy: [from] });
      return;
    }
    external.imports += 1;
    external.typeOnly &&= typeOnly;
    external.declared &&= declared;
    if (!external.importedBy.includes(from)) external.importedBy.push(from);
  };

  for (const file of paths) {
    const from = nodeId('file', file);
    const source = readFileSync(join(root, file), 'utf8');
    const parsed = parseImports(file, source);
    const parent = parentOf(file);
    const usage: FileUsage = { path: file, parent, imports: [], patterns: parsed.patterns };
    usages.push(usage);
    files.push({
      id: from,
      kind: 'file',
      name: basename(file),
      parent,
      path: file,
      loc: parsed.loc,
      hash: hashOf(source),
      ...variants.get(file),
    });
    if (findShared?.(file)) {
      sharedExports.set(file, parsed.exports);
      if (parsed.runsOnLoad) runners.add(file);
    }
    for (const message of parsed.errors) warnings.push({ path: file, message });

    for (const { specifier, text, line, typeOnly, dynamic, names, isReexport } of parsed.imports) {
      if (specifier === null) {
        unresolved.push({ from, specifier: text, line, reason: 'not-literal' });
        continue;
      }
      const target = resolveImport(file, specifier);
      if (target.type === 'not-found') {
        unresolved.push({ from, specifier, line, reason: 'not-found' });
      } else if (target.type === 'external') {
        const declared = target.kind !== 'package' || isDeclared(file, target.name);
        addExternal(from, target, declared, typeOnly);
      } else if (target.type === 'outside-root') {
        skippedImports.push({ from, specifier, line, target: target.path, reason: 'outside-root' });
      } else if (known.has(target.path)) {
        imports.push({ from, to: nodeId('file', target.path), typeOnly, dynamic });
        usage.imports.push({ to: target.path, names, typeOnly, isPassedOn: isReexport });
        if (findShared?.(target.path)) {
          sharedImports.push({ from: file, to: target.path, names, typeOnly });
        }
      } else {
        const reason = !isSourceFile(target.path)
          ? 'asset'
          : isTestFile(target.path)
            ? 'test'
            : 'excluded';
        skippedImports.push({ from, specifier, line, target: target.path, reason });
      }
    }
  }

  const tests = testPaths.map((file) => ({
    path: file,
    loc: countLines(readFileSync(join(root, file), 'utf8')),
    parent: parentOf(file),
  }));

  const loads = new Map(
    usages.map(({ path, imports: own }) => [
      path,
      own.filter((item) => item.names.length === 0 && !item.typeOnly).map((item) => item.to),
    ]),
  );
  const found =
    findShared &&
    collectElements({
      ...{ files, imports: sharedImports, find: findShared },
      moduleOf: moduleIdOf,
      exportsOf: (path) => sharedExports.get(path),
      runsOnLoad: (path) => runners.has(path),
      loadsOf: (path) => loads.get(path) ?? [],
      resolve: (from, specifier) => {
        const target = resolveImport(from, specifier);
        return target.type === 'file' && known.has(target.path) ? target.path : null;
      },
    });

  const usage = collectUsage({
    ...{ root, files: usages, tests: testPaths, excluded, resolveImport, entries },
    packages: new Set(['', ...manifests.keys()]),
    topLayer: top?.sliced === false ? `${prefix}${top.name}` : null,
    reader: found?.reader ?? null,
  });

  return buildGraph({
    usage,
    ...(found && {
      elementLinks: found.elementLinks,
      elements: found.elements.map((element) => ({
        ...element,
        description:
          element.kind === 'folder' ? describeFolder(root, element.path, readmes) : null,
      })),
    }),
    project: { name: projectName(root, fallbackName ?? basename(root)), preset: preset.name, sourceRoot },
    containers: [...containers.values()],
    files,
    imports,
    tests,
    externals: [...externals.values()].sort((a, b) => compare(a.name, b.name)),
    unresolved,
    skippedImports,
    excluded,
    warnings,
  });
}
