import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Rename } from '@archview/core';
import { isReadme } from './readme.js';
import { isSourceFile } from './walk.js';

/** Part of the cache path: raise it when the way commits are unpacked changes. */
const CACHE_VERSION = 'v2';
const MAX_OUTPUT = 2 ** 30;

export interface FileStatus {
  status: 'added' | 'removed' | 'changed' | 'renamed';
  /** Path in head; for a removed file, in base. */
  path: string;
  /** Only for renames. */
  from?: string;
  similarity?: number;
}

export interface Commit {
  sha: string;
  subject: string;
}

export interface Branch {
  name: string;
  commit: string;
  /** ISO 8601. */
  date: string;
  subject: string;
}

export interface DiffLine {
  type: 'same' | 'added' | 'removed';
  text: string;
}

export interface UnpackedFile {
  path: string;
  content: Buffer;
}

const readText = (bytes: Buffer): string => bytes.toString('utf8').replace(/\0.*$/s, '');

/** `length key=value\n` records of a pax header. The length is in bytes. */
function readPaxPath(content: Buffer): string | null {
  let path: string | null = null;
  for (let at = 0; at < content.length; ) {
    const space = content.indexOf(' ', at);
    const length = Number(content.toString('latin1', at, space));
    if (space === -1 || !(length > 0)) break;
    const record = content.toString('utf8', space + 1, at + length - 1);
    if (record.startsWith('path=')) path = record.slice('path='.length);
    at += length;
  }
  return path;
}

/** Regular files of a tar made by `git archive`. Links are skipped, as in a scan of a folder. */
export function* readTar(tar: Buffer): Generator<UnpackedFile> {
  let longPath: string | null = null;
  for (let at = 0; at + 512 <= tar.length; ) {
    const header = tar.subarray(at, at + 512);
    if (header[0] === 0) return;
    const size = parseInt(readText(header.subarray(124, 136)), 8);
    const type = String.fromCharCode(header[156] ?? 0);
    const content = tar.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;

    if (type === 'x') {
      longPath = readPaxPath(content);
      continue;
    }
    if (type === '0' || type === '\0') {
      const prefix = readText(header.subarray(345, 500));
      const name = readText(header.subarray(0, 100));
      yield { path: longPath ?? (prefix ? `${prefix}/${name}` : name), content };
    }
    longPath = null;
  }
}

/** Only these are ever read; of other files the scanner needs just the names. */
const isContentNeeded = (path: string): boolean =>
  isSourceFile(path) || isReadme(path) || /(?:\.json|\.ya?ml|\.gitignore|\.archviewignore)$/.test(path);

export const defaultCacheFolder = (): string =>
  process.env['ARCHVIEW_CACHE'] ?? join(homedir(), '.cache', 'archview');

/** Reads a repository. No command here changes it: commits are unpacked into the cache folder. */
export function openRepository(folder: string, cacheFolder = defaultCacheFolder()) {
  const git = (...args: string[]): Buffer => {
    try {
      return execFileSync('git', ['--no-optional-locks', '-C', folder, ...args], {
        maxBuffer: MAX_OUTPUT,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' },
      });
    } catch (error) {
      const { stderr, message } = error as Error & { stderr?: Buffer };
      throw new Error(stderr?.toString('utf8').trim() || message);
    }
  };
  const line = (...args: string[]): string => git(...args).toString('utf8').trim();
  const lines = (...args: string[]): string[] => line(...args).split('\n').filter(Boolean);

  /** Folder inside the repository, '' for its root. */
  const prefix = line('rev-parse', '--show-prefix').replace(/\/$/, '');

  const resolveCommit = (ref: string): string => {
    try {
      return line('rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`);
    } catch {
      throw new Error(`Не знайдено гілку або коміт: ${ref}`);
    }
  };

  const mergeBase = (base: string, head: string): string => {
    try {
      return line('merge-base', base, head);
    } catch {
      throw new Error('У цих двох версій немає спільного предка');
    }
  };

  /** Unpacks a commit once and returns the scanned folder inside of it. */
  const unpack = (sha: string): string => {
    const target = join(cacheFolder, CACHE_VERSION, sha);
    if (!existsSync(target)) {
      mkdirSync(dirname(target), { recursive: true });
      // Renamed when complete, so an interrupted run leaves no half of a commit behind.
      const partial = mkdtempSync(`${target}-`);
      try {
        for (const { path, content } of readTar(git('archive', '--format=tar', sha))) {
          const file = join(partial, path);
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, isContentNeeded(path) ? content : '');
        }
        if (!existsSync(target)) renameSync(partial, target);
      } finally {
        rmSync(partial, { recursive: true, force: true });
      }
    }
    return join(target, prefix);
  };

  /** Without `head`: the tracked files as they are on the disk. */
  const changedFiles = (base: string, head?: string): FileStatus[] => {
    const fields = git(
      ...['diff', '--no-ext-diff', '--no-textconv', '--relative', '--find-renames=50%', '-l0'],
      ...['--name-status', '-z', base, ...(head === undefined ? [] : [head]), '--'],
    )
      .toString('utf8')
      .split('\0');
    const result: FileStatus[] = [];
    for (let at = 0; at + 1 < fields.length; ) {
      const code = fields[at++] ?? '';
      const path = fields[at++] ?? '';
      if (code.startsWith('R')) {
        const similarity = Number(code.slice(1)) / 100;
        result.push({ status: 'renamed', path: fields[at++] ?? '', from: path, similarity });
      } else {
        result.push({
          status: code === 'A' ? 'added' : code === 'D' ? 'removed' : 'changed',
          path,
        });
      }
    }
    return result;
  };

  /** For a branch that is merged already: the state of base right before that merge. */
  const beforeMerge = (base: string, head: string): string | null => {
    const merges = line(
      ...['rev-list', '--merges', '--ancestry-path', '--parents', '--reverse', `${head}..${base}`],
    );
    for (const commit of merges.split('\n')) {
      const [, first, ...others] = commit.split(' ');
      if (first !== undefined && others.includes(head)) return first;
    }
    return null;
  };

  /** Commits of head itself after `base`, oldest first; the last one is always head. */
  const commits = (base: string, head: string): Commit[] => {
    const list = lines(
      ...['log', '--first-parent', `--ancestry-path=${base}`, '--reverse', '--format=%H%x00%s'],
      ...[`${base}..${head}`, '--'],
    ).map((entry) => {
      const [sha = '', subject = ''] = entry.split('\0');
      return { sha, subject };
    });
    if (list.at(-1)?.sha === head || base === head) return list;
    return [...list, { sha: head, subject: line('log', '-1', '--format=%s', head, '--') }];
  };

  /** Local and remote branches, the most recent first. */
  const branches = (): Branch[] =>
    lines(
      ...['for-each-ref', '--sort=-committerdate'],
      '--format=%(refname)%00%(refname:short)%00%(objectname)%00%(committerdate:iso-strict)%00%(subject)',
      ...['refs/heads', 'refs/remotes'],
    ).flatMap((entry) => {
      const [ref = '', name = '', commit = '', date = '', subject = ''] = entry.split('\0');
      return ref.endsWith('/HEAD') ? [] : [{ name, commit, date, subject }];
    });

  /** `HEAD` when a commit is checked out instead of a branch. */
  const currentBranch = (): string => line('rev-parse', '--abbrev-ref', 'HEAD');

  const mergedInto = (commit: string): Set<string> =>
    new Set(
      lines(
        ...['for-each-ref', `--merged=${commit}`, '--format=%(refname:short)'],
        ...['refs/heads', 'refs/remotes'],
      ),
    );

  /** Every line of a file with what happened to it. */
  const diffFile = (from: { sha: string; path: string }, to: typeof from): DiffLine[] => {
    const blob = ({ sha, path }: typeof from): string =>
      `${sha}:${prefix === '' ? '' : `${prefix}/`}${path}`;
    const output = git(
      ...['diff', '--no-ext-diff', '--no-textconv', '--no-color', '-U10000000'],
      ...['--end-of-options', blob(from), blob(to)],
    ).toString('utf8');
    const start = output.indexOf('\n@@');
    if (start === -1) return [];
    return output
      .slice(output.indexOf('\n', start + 1) + 1)
      .replace(/\n$/, '')
      .split('\n')
      .filter((text) => !text.startsWith('\\'))
      .map((text) => ({
        type: text[0] === '+' ? 'added' : text[0] === '-' ? 'removed' : 'same',
        text: text.slice(1).replace(/\r$/, ''),
      }));
  };

  /** What git shows for the given paths, without its header. For files outside of the graph. */
  const patch = (base: string, head: string, paths: readonly string[]): string => {
    const output = git(
      ...['--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv', '--no-color'],
      ...['--relative', '--find-renames=50%', '-U5', '--end-of-options', base, head, '--', ...paths],
    ).toString('utf8');
    const start = output.indexOf('\n@@');
    return start === -1 ? '' : output.slice(start + 1).replaceAll('\r\n', '\n');
  };

  return {
    resolveCommit,
    mergeBase,
    unpack,
    changedFiles,
    beforeMerge,
    commits,
    branches,
    currentBranch,
    mergedInto,
    diffFile,
    patch,
  };
}

export const toRenames = (files: readonly FileStatus[]): Rename[] =>
  files.flatMap(({ from, path, similarity }) =>
    from === undefined ? [] : [{ from, to: path, similarity: similarity ?? 0 }],
  );
