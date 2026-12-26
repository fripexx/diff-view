import { readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import type { Platform } from '@archview/core';
import { isObject, readJsonObject, type JsonObject } from './json.js';

/** In the order in which they stand in for a missing plain file. */
export const PLATFORMS: readonly Platform[] = ['native', 'ios', 'android', 'web'];

const EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.d.ts', '.json'];

// The plain file is what TypeScript sees; platform files matter only when there is none.
const SUFFIXES = [
  ...EXTENSIONS,
  ...PLATFORMS.flatMap((platform) => EXTENSIONS.map((extension) => `.${platform}${extension}`)),
];

/** TypeScript sources are imported by the name of the JavaScript they compile to. */
const COMPILED_FROM: Record<string, string[]> = {
  '.js': ['.ts', '.tsx', '.d.ts'],
  '.jsx': ['.tsx', '.d.ts'],
  '.mjs': ['.mts', '.d.mts'],
  '.cjs': ['.cts', '.d.cts'],
};

const CONDITIONS = new Set(['types', 'import', 'require', 'node', 'react-native', 'default']);
const IMAGE = /\.(?:png|jpe?g|gif|webp|bmp)$/i;

/** Finds the file a path without an extension stands for. All paths are absolute. */
export function createFileLookup(root: string) {
  const listings = new Map<string, Map<string, 'file' | 'directory'>>();

  const listing = (folder: string): Map<string, 'file' | 'directory'> => {
    let names = listings.get(folder);
    if (!names) {
      names = new Map();
      listings.set(folder, names);
      try {
        for (const entry of readdirSync(folder, { withFileTypes: true })) {
          const target = entry.isSymbolicLink()
            ? statSync(join(folder, entry.name), { throwIfNoEntry: false })
            : entry;
          if (target?.isFile()) names.set(entry.name, 'file');
          else if (target?.isDirectory()) names.set(entry.name, 'directory');
        }
      } catch {
        // No such folder, or no access to it: nothing can be found there.
      }
    }
    return names;
  };

  const prefix = root.endsWith(sep) ? root : root + sep;
  const isInside = (path: string): boolean => path.startsWith(prefix);

  /** Compares names exactly, so the result on Windows and macOS is the same as on Linux. */
  const kindOf = (path: string): 'file' | 'directory' | undefined => {
    const parent = dirname(path);
    if (path === root || parent === path) return 'directory';
    const kind = listing(parent).get(basename(path));
    return kind && isInside(parent) && kindOf(parent) !== 'directory' ? undefined : kind;
  };
  const isFile = (path: string): boolean => kindOf(path) === 'file';

  const findFile = (path: string): string | null => {
    const compiled = /\.[cm]?jsx?$/.exec(path)?.[0] ?? '';
    const stem = path.slice(0, path.length - compiled.length);
    const candidates = [
      ...(COMPILED_FROM[compiled] ?? []).map((extension) => stem + extension),
      path,
      ...SUFFIXES.map((suffix) => path + suffix),
      // Metro picks `logo@2x.png` for `logo.png`.
      ...(IMAGE.test(path)
        ? ['@1x', '@2x', '@3x', '@4x'].map((scale) =>
            path.replace(IMAGE, (extension) => scale + extension),
          )
        : []),
    ];
    return candidates.find(isFile) ?? null;
  };

  const manifestOf = (folder: string): JsonObject | null => {
    try {
      return isFile(join(folder, 'package.json'))
        ? readJsonObject(join(folder, 'package.json'))
        : null;
    } catch {
      return null;
    }
  };

  const findIndex = (folder: string): string | null => {
    if (kindOf(folder) !== 'directory') return null;
    const main = manifestOf(folder)?.['main'];
    const fromMain = typeof main === 'string' ? findFile(join(folder, main)) : null;
    return fromMain ?? findFile(join(folder, 'index'));
  };

  const find = (path: string): string | null => findFile(path) ?? findIndex(path);

  const pickCondition = (value: unknown): string | null => {
    if (typeof value === 'string') return value;
    if (!isObject(value)) return null;
    for (const [condition, target] of Object.entries(value)) {
      const picked = CONDITIONS.has(condition) ? pickCondition(target) : null;
      if (picked !== null) return picked;
    }
    return null;
  };

  /** `#name` through `imports` of the closest package.json. May return a bare specifier. */
  const mapSubpath = (folder: string, specifier: string): string | null => {
    for (let current = folder; ; current = dirname(current)) {
      const manifest = manifestOf(current);
      if (manifest) {
        const imports = isObject(manifest['imports']) ? manifest['imports'] : {};
        for (const [pattern, value] of Object.entries(imports)) {
          const [prefix = '', suffix] = pattern.split('*');
          const target = pickCondition(value);
          if (target === null) continue;
          const matches =
            suffix === undefined
              ? pattern === specifier
              : specifier.length >= prefix.length + suffix.length &&
                specifier.startsWith(prefix) &&
                specifier.endsWith(suffix);
          if (!matches) continue;
          const rest = specifier.slice(prefix.length, specifier.length - (suffix?.length ?? 0));
          const mapped = suffix === undefined ? target : target.replaceAll('*', () => rest);
          return mapped.startsWith('.') ? resolve(current, mapped) : mapped;
        }
        return null;
      }
      if (current === root || dirname(current) === current) return null;
    }
  };

  return { find, findIndex, mapSubpath };
}
