import { builtinModules } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createFileLookup } from './lookup.js';
import { createTsconfigReader, matchPaths } from './tsconfig.js';

const BUILTINS = new Set(builtinModules);
const PACKAGE_NAME = /^(?:@[a-z0-9~_-][a-z0-9~._-]*\/)?[a-z0-9_-][a-z0-9~._-]*$/i;

export type Resolution =
  | { type: 'file'; path: string }
  | { type: 'outside-root'; path: string }
  | { type: 'external'; name: string; kind: 'package' | 'builtin' | 'virtual' }
  | { type: 'not-found' };

/** Works from the specifier alone, so node_modules is never needed. */
function classifyBare(specifier: string): Resolution {
  if (specifier.startsWith('node:')) return { type: 'external', name: specifier, kind: 'builtin' };
  if (BUILTINS.has(specifier)) {
    return { type: 'external', name: `node:${specifier}`, kind: 'builtin' };
  }
  // `virtual:x`, `cloudflare:workers`, `https://...`
  if (/^[a-z][a-z0-9+.-]*:/i.test(specifier)) {
    return { type: 'external', name: specifier, kind: 'virtual' };
  }
  const name = specifier.split('/', specifier.startsWith('@') ? 2 : 1).join('/');
  const valid = PACKAGE_NAME.test(name) && (!name.startsWith('@') || name.includes('/'));
  return valid ? { type: 'external', name, kind: 'package' } : { type: 'not-found' };
}

export interface ResolverOptions {
  root: string;
  isDeclared: (fromPath: string, packageName: string) => boolean;
  onWarning: (path: string, message: string) => void;
}

export function createResolver({ root, isDeclared, onWarning }: ResolverOptions) {
  const toRelative = (absolute: string): string => relative(root, absolute).split(sep).join('/');
  const pathConfigs = createTsconfigReader((file, message) => onWarning(toRelative(file), message));
  const lookup = createFileLookup(root);

  const located = (path: string | null): Resolution | null => {
    if (path === null) return null;
    const found = toRelative(path);
    // An absolute result means another drive on Windows.
    const outside = found.startsWith('../') || isAbsolute(found);
    return { type: outside ? 'outside-root' : 'file', path: found };
  };

  return function resolveImport(fromPath: string, rawSpecifier: string): Resolution {
    const folder = dirname(join(root, fromPath));
    // Vite style suffixes: `./icon.svg?react`.
    const specifier = rawSpecifier.replace(/(?<=.)\?.*$/, '');

    if (/^\.{1,2}(?:\/|$)/.test(specifier)) {
      const target = resolve(folder, specifier);
      // `.`, `..` and a trailing slash can only mean a folder.
      const onlyFolder = /(?:^|\/)\.{0,2}$/.test(specifier);
      const path = onlyFolder ? lookup.findIndex(target) : lookup.find(target);
      return located(path) ?? { type: 'not-found' };
    }
    if (specifier.startsWith('/')) return { type: 'not-found' };

    let aliased = false;
    for (const config of pathConfigs(folder)) {
      const match = matchPaths(config, specifier);
      if (match && match.pattern !== '*') aliased = true;
      const targets = [...(match?.targets ?? [])];
      if (config.baseUrl !== null) targets.push(join(config.baseUrl, specifier));
      for (const target of targets) {
        const resolution = located(lookup.find(target));
        if (resolution) return resolution;
      }
    }

    if (specifier.startsWith('#')) {
      const mapped = lookup.mapSubpath(folder, specifier);
      if (mapped === null) return { type: 'not-found' };
      if (!isAbsolute(mapped)) return classifyBare(mapped);
      return located(lookup.find(mapped)) ?? { type: 'not-found' };
    }

    const bare = classifyBare(specifier);
    // An alias that leads nowhere is a broken import, unless it is really a package.
    if (aliased && bare.type === 'external' && bare.kind === 'package') {
      return isDeclared(fromPath, bare.name) ? bare : { type: 'not-found' };
    }
    return bare;
  };
}
