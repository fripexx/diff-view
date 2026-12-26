import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { isObject, readJsonObject, type JsonObject } from './json.js';

interface PathMapping {
  pattern: string;
  /** Absolute; may contain `*`. */
  targets: string[];
}

export interface PathConfig {
  baseUrl: string | null;
  paths: PathMapping[];
}

const strings = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter((item) => typeof item === 'string');

/**
 * Reads `paths` and `baseUrl` itself instead of using the resolver's tsconfig support: configs
 * often extend one from node_modules, which is missing when a commit is scanned. Such a base is
 * skipped, so the result is the same with and without node_modules.
 */
export function createTsconfigReader(onError: (file: string, message: string) => void) {
  const byFolder = new Map<string, PathConfig[]>();

  const read = (file: string): JsonObject | null => {
    try {
      return readJsonObject(file);
    } catch (error) {
      onError(file, `cannot read: ${(error as Error).message}`);
      return null;
    }
  };

  const load = (file: string, leafFolder: string, seen: readonly string[]): PathConfig => {
    const own: PathConfig = { baseUrl: null, paths: [] };
    const json = seen.includes(file) ? null : read(file);
    if (!json) return own;

    const folder = dirname(file);
    const locate = (target: string, from: string): string =>
      resolve(from, target.replace('${configDir}', () => leafFolder));

    for (const base of strings(json['extends'])) {
      if (!base.startsWith('.') && !isAbsolute(base)) continue;
      const target = resolve(folder, base);
      const found = [target, `${target}.json`, join(target, 'tsconfig.json')].find(
        (candidate) => candidate.endsWith('.json') && existsSync(candidate),
      );
      if (!found) {
        onError(file, `extends a missing config: ${base}`);
        continue;
      }
      const inherited = load(found, leafFolder, [...seen, file]);
      if (inherited.baseUrl !== null) own.baseUrl = inherited.baseUrl;
      if (inherited.paths.length > 0) own.paths = inherited.paths;
    }

    const options = isObject(json['compilerOptions']) ? json['compilerOptions'] : {};
    if (typeof options['baseUrl'] === 'string') own.baseUrl = locate(options['baseUrl'], folder);
    if (isObject(options['paths'])) {
      const from = own.baseUrl ?? folder;
      own.paths = Object.entries(options['paths']).map(([pattern, targets]) => ({
        pattern,
        targets: strings(targets).map((target) => locate(target, from)),
      }));
    }
    return own;
  };

  /** Configs of the closest tsconfig.json (or jsconfig.json), project references included. */
  const configsFor = (folder: string): PathConfig[] => {
    const cached = byFolder.get(folder);
    if (cached) return cached;

    let configs: PathConfig[] = [];
    const file = ['tsconfig.json', 'jsconfig.json']
      .map((name) => join(folder, name))
      .find((candidate) => existsSync(candidate));
    if (file) {
      const references = read(file)?.['references'];
      const referenced = (Array.isArray(references) ? references : [])
        .flatMap((reference) => (isObject(reference) ? strings(reference['path']) : []))
        .map((path) => resolve(folder, path))
        .map((path) => (path.endsWith('.json') ? path : join(path, 'tsconfig.json')));
      configs = [file, ...referenced]
        .map((target) => load(target, dirname(target), []))
        .filter((config) => config.baseUrl !== null || config.paths.length > 0);
    } else if (dirname(folder) !== folder) {
      configs = configsFor(dirname(folder));
    }
    byFolder.set(folder, configs);
    return configs;
  };

  return configsFor;
}

/** Same rule as in TypeScript: an exact pattern first, then the longest prefix before `*`. */
export function matchPaths(config: PathConfig, specifier: string): PathMapping | null {
  let best: PathMapping | null = null;
  let bestPrefix = -1;
  for (const { pattern, targets } of config.paths) {
    const star = pattern.indexOf('*');
    if (star === -1) {
      if (pattern === specifier) return { pattern, targets };
      continue;
    }
    const suffix = pattern.slice(star + 1);
    if (
      star > bestPrefix &&
      specifier.length >= star + suffix.length &&
      specifier.startsWith(pattern.slice(0, star)) &&
      specifier.endsWith(suffix)
    ) {
      const matched = specifier.slice(star, specifier.length - suffix.length);
      best = { pattern, targets: targets.map((target) => target.replace('*', () => matched)) };
      bestPrefix = star;
    }
  }
  return best;
}
