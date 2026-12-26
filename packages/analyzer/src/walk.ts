import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compare, type Exclusion } from '@archview/core';
import ignore, { type Ignore } from 'ignore';
import { isObject, readJsonObject, type JsonObject } from './json.js';

export const IGNORE_FILE = '.archviewignore';

export const DEFAULT_EXCLUDES = [
  'node_modules/',
  '.git/',
  '.vscode/',
  '.idea/',
  'dist/',
  'build/',
  'coverage/',
  '.expo/',
];

/** Too big to look into, even to count what is inside. */
const NEVER_COUNTED = new Set(['node_modules', '.git']);

const SOURCE_FILE = /\.[cm]?[jt]sx?$/;
const TEST_FILE = /(?:^|\/)(?:__tests__|__mocks__)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/;

export const isSourceFile = (path: string): boolean => SOURCE_FILE.test(path);
export const isTestFile = (path: string): boolean => TEST_FILE.test(path);

type Source = Exclusion['source'];

interface Rule {
  pattern: string;
  source: Source;
}

export interface WalkResult {
  files: string[];
  tests: string[];
  excluded: Exclusion[];
  /** Dependency names by folder of each package.json; '' is the root. */
  manifests: Map<string, Set<string>>;
  warnings: { path: string; message: string }[];
}

const readLines = (file: string): string[] =>
  existsSync(file) ? readFileSync(file, 'utf8').replace(/^﻿/, '').split(/\r?\n/) : [];

const escapePattern = (path: string): string => path.replace(/[\\*?[\]!# ]/g, '\\$&');

/** Rewrites a pattern of a nested .gitignore so that it can be matched from the root. */
function fromFolder(folder: string, pattern: string): string {
  if (folder === '' || /^\s*(?:#|$)/.test(pattern)) return pattern;
  const negated = pattern.startsWith('!');
  const body = negated ? pattern.slice(1) : pattern;
  const anchored = body.replace(/\/\s*$/, '').includes('/');
  const tail = anchored ? body.replace(/^\//, '') : `**/${body}`;
  return `${negated ? '!' : ''}/${escapePattern(folder)}/${tail}`;
}

function dependenciesOf(manifest: JsonObject): Set<string> {
  const fields = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
  return new Set(
    fields.flatMap((field) => {
      const section = manifest[field];
      return isObject(section) ? Object.keys(section) : [];
    }),
  );
}

/** A routes folder set through the expo-router plugin in app.json. */
function configuredRouterRoot(folder: string): string | null {
  let config: JsonObject | null;
  try {
    config = readJsonObject(join(folder, 'app.json'));
  } catch {
    return null;
  }
  const expo = isObject(config?.['expo']) ? config['expo'] : config;
  const plugins = expo?.['plugins'];
  for (const plugin of Array.isArray(plugins) ? plugins : []) {
    if (!Array.isArray(plugin) || plugin[0] !== 'expo-router' || !isObject(plugin[1])) continue;
    const root = plugin[1]['root'];
    if (typeof root === 'string') return root.replace(/^\.?\//, '').replace(/\/$/, '');
  }
  return null;
}

/** Expo Router uses app/, and src/app/ only when there is no app/. */
function routerFolder(folder: string): string | null {
  const candidates = [configuredRouterRoot(folder), 'app', 'src/app'];
  return candidates.find((name) => name !== null && existsSync(join(folder, name))) ?? null;
}

export function walk(root: string): WalkResult {
  const result: WalkResult = {
    files: [],
    tests: [],
    excluded: [],
    manifests: new Map(),
    warnings: [],
  };
  const userRules = readLines(join(root, IGNORE_FILE)).map(
    (pattern): Rule => ({ pattern, source: 'archviewignore' }),
  );

  // The last matching pattern wins: only the user's patterns can restore a default.
  const matcher = (git: Rule[], defaults: Rule[]): Ignore =>
    ignore({ ignorecase: false }).add(
      [...git, ...defaults, ...userRules].map(({ pattern, source }) => ({ pattern, mark: source })),
    );

  const countSourceFiles = (path: string): number => {
    let total = 0;
    for (const entry of readdirSync(join(root, path), { withFileTypes: true })) {
      if (entry.isFile() && isSourceFile(entry.name)) total += 1;
      else if (entry.isDirectory() && !NEVER_COUNTED.has(entry.name)) {
        total += countSourceFiles(`${path}/${entry.name}`);
      }
    }
    return total;
  };

  /** Reads the package.json of a folder; returns the rules that follow from it. */
  const readManifest = (folder: string): Rule[] => {
    const absolute = join(root, folder);
    try {
      const manifest = readJsonObject(join(absolute, 'package.json'));
      if (!manifest) return [];
      const dependencies = dependenciesOf(manifest);
      result.manifests.set(folder, dependencies);
      const routes = dependencies.has('expo-router') ? routerFolder(absolute) : null;
      if (routes === null) return [];
      const path = folder === '' ? routes : `${folder}/${routes}`;
      return [{ pattern: `/${escapePattern(path)}/`, source: 'expo-router' }];
    } catch (error) {
      result.warnings.push({
        path: folder === '' ? 'package.json' : `${folder}/package.json`,
        message: `cannot read: ${(error as Error).message}`,
      });
      return [];
    }
  };

  const visit = (
    folder: string,
    parentDefaults: Rule[],
    parentGit: Rule[],
    inherited: Ignore | null,
  ): void => {
    const ownGit = readLines(join(root, folder, '.gitignore')).map(
      (pattern): Rule => ({ pattern: fromFolder(folder, pattern), source: 'gitignore' }),
    );
    const ownDefaults = readManifest(folder);
    const defaults = [...parentDefaults, ...ownDefaults];
    const git = [...parentGit, ...ownGit];
    const unchanged = ownDefaults.length + ownGit.length === 0;
    const rules = inherited && unchanged ? inherited : matcher(git, defaults);

    const entries = readdirSync(join(root, folder), { withFileTypes: true });
    for (const entry of entries.sort((a, b) => compare(a.name, b.name))) {
      const path = folder === '' ? entry.name : `${folder}/${entry.name}`;
      const isDirectory = entry.isDirectory();
      if (!isDirectory && !(entry.isFile() && isSourceFile(path))) continue;

      const { ignored, rule } = rules.test(isDirectory ? `${path}/` : path);
      if (ignored) {
        const source = (rule?.mark ?? 'default') as Source;
        const counted =
          (source === 'expo-router' || source === 'archviewignore') &&
          !NEVER_COUNTED.has(entry.name);
        result.excluded.push({
          path,
          type: isDirectory ? 'directory' : 'file',
          source,
          pattern: rule?.pattern ?? '',
          ...(counted ? { sourceFiles: isDirectory ? countSourceFiles(path) : 1 } : {}),
        });
      } else if (isDirectory) visit(path, defaults, git, rules);
      else if (isTestFile(path)) result.tests.push(path);
      else result.files.push(path);
    }
  };

  const defaults = DEFAULT_EXCLUDES.map((pattern): Rule => ({ pattern, source: 'default' }));
  visit('', defaults, [], null);
  return result;
}
