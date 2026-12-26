import { basename, join, resolve } from 'node:path';
import {
  checkGraph,
  detectMoves,
  diffGraphs,
  diffViolations,
  type Graph,
  type GraphDiff,
  type ViolationsDiff,
} from '@archview/core';
import { CONFIG_FILE, loadConfig, type ArchitectureConfig } from './config.js';
import { openRepository, toRenames } from './git.js';
import { scan } from './scan.js';

export interface WorkingOptions {
  /** Branch that the work started from. */
  base?: string;
  config?: string;
  cacheFolder?: string;
}

export interface WorkingState {
  config: ArchitectureConfig;
  /** Last commit shared with the base branch. */
  mergeBase: string;
  base: Graph;
  head: Graph;
  diff: GraphDiff;
  violations: ViolationsDiff;
}

/** The files as they are on the disk now, not only what is committed, compared with the base. */
export function readWorking(path: string, options: WorkingOptions = {}): WorkingState {
  const root = resolve(path);
  const repository = openRepository(root, options.cacheFolder);
  const mergeBase = repository.mergeBase(
    repository.resolveCommit(options.base ?? 'main'),
    repository.resolveCommit('HEAD'),
  );
  const config = loadConfig(options.config ?? join(root, CONFIG_FILE));
  const { preset, rules, exceptions, entries } = config;
  const base = scan(repository.unpack(mergeBase), {
    ...{ preset, fallbackName: basename(root), exclusionsFrom: root, entries },
  });
  const head = scan(root, { preset, entries });
  const moves = detectMoves(base, head, toRenames(repository.changedFiles(mergeBase)));
  return {
    ...{ config, mergeBase, base, head },
    diff: diffGraphs(base, head, moves),
    violations: diffViolations(
      checkGraph(base, rules, exceptions).violations,
      checkGraph(head, rules, exceptions).violations,
      moves,
    ),
  };
}
