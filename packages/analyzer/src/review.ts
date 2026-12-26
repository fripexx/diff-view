import { basename, join, resolve } from 'node:path';
import {
  checkGraph,
  compare,
  detectMoves,
  diffGraphs,
  diffViolations,
  exceptionSchema,
  graphDiffSchema,
  nodeId,
  violationsDiffSchema,
} from '@archview/core';
import { z } from 'zod';
import { CONFIG_FILE, loadConfig } from './config.js';
import { openRepository, toRenames, type FileStatus } from './git.js';
import { scan } from './scan.js';
import { isSourceFile, isTestFile, walk } from './walk.js';

export const REVIEW_VERSION = 1;

const refSchema = z.strictObject({ ref: z.string(), commit: z.string() });

export const reviewSchema = z.strictObject({
  version: z.literal(REVIEW_VERSION),
  source: z.strictObject({
    base: refSchema,
    head: refSchema,
    /** What head is compared with: the last commit it shares with base. */
    mergeBase: z.string(),
    /** When head is merged into base already: the commit to give as base to see its changes. */
    beforeMerge: z.string().nullable(),
  }),
  diff: graphDiffSchema,
  violations: violationsDiffSchema,
  unusedExceptions: z.array(exceptionSchema),
  /** Both sides are scanned with the exclusions of head; here is how those of base differ. */
  exclusions: z.strictObject({
    onlyInBase: z.array(z.string()),
    onlyInHead: z.array(z.string()),
  }),
  /** Changed files that are not in the graph. */
  otherFiles: z.array(
    z.strictObject({
      path: z.string(),
      status: z.enum(['added', 'removed', 'changed', 'renamed']),
      kind: z.enum(['test', 'excluded', 'not-source']),
    }),
  ),
});
export type Review = z.infer<typeof reviewSchema>;

export interface ReviewOptions {
  base?: string;
  head?: string;
  /** Path of a config to use instead of the one in the repository. */
  config?: string;
  cacheFolder?: string;
}

/** Compares two versions of a repository. The repository itself is only read. */
export function review(path: string, options: ReviewOptions = {}): Review {
  const { base = 'main', head = 'HEAD' } = options;
  const root = resolve(path);
  const repository = openRepository(root, options.cacheFolder);
  const baseCommit = repository.resolveCommit(base);
  const headCommit = repository.resolveCommit(head);
  const mergeBase = repository.mergeBase(baseCommit, headCommit);
  const oldRoot = repository.unpack(mergeBase);
  const newRoot = repository.unpack(headCommit);

  // One config and one set of exclusions for both sides: changing them is not a change of code.
  const { preset, rules, exceptions } = loadConfig(options.config ?? join(newRoot, CONFIG_FILE));
  const fallbackName = basename(root);
  const before = scan(oldRoot, { preset, fallbackName, exclusionsFrom: newRoot });
  const after = scan(newRoot, { preset, fallbackName });
  const ownRules = walk(oldRoot).rules;
  const headRules = walk(newRoot).rules;

  const files = repository.changedFiles(mergeBase, headCommit);
  const moves = detectMoves(before, after, toRenames(files));
  const checked = checkGraph(after, rules, exceptions);

  const known = new Set([...before.nodes, ...after.nodes].map((node) => node.id));
  const inGraph = ({ path: to, from = to }: FileStatus): boolean =>
    known.has(nodeId('file', from)) || known.has(nodeId('file', to));

  return reviewSchema.parse({
    version: REVIEW_VERSION,
    source: {
      base: { ref: base, commit: baseCommit },
      head: { ref: head, commit: headCommit },
      mergeBase,
      beforeMerge:
        mergeBase === headCommit && baseCommit !== headCommit
          ? repository.beforeMerge(baseCommit, headCommit)
          : null,
    },
    diff: diffGraphs(before, after, moves),
    violations: diffViolations(
      checkGraph(before, rules, exceptions).violations,
      checked.violations,
      moves,
    ),
    unusedExceptions: checked.unusedExceptions,
    exclusions: {
      onlyInBase: [...ownRules].filter((rule) => !headRules.has(rule)).sort(compare),
      onlyInHead: [...headRules].filter((rule) => !ownRules.has(rule)).sort(compare),
    },
    otherFiles: files
      .filter((file) => !inGraph(file))
      .map(({ path: file, status }) => ({
        path: file,
        status,
        kind: !isSourceFile(file) ? 'not-source' : isTestFile(file) ? 'test' : 'excluded',
      })),
  } satisfies Review);
}
