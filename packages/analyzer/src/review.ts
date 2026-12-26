import { readFileSync } from 'node:fs';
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
  type EdgeChange,
  type NodeChange,
} from '@archview/core';
import { z } from 'zod';
import { CONFIG_FILE, loadConfig } from './config.js';
import { openRepository, toRenames, type DiffLine, type FileStatus } from './git.js';
import { importSites, scan, type ImportSite } from './scan.js';
import { isSourceFile, isTestFile, walk } from './walk.js';

export const REVIEW_VERSION = 3;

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

export type Side = 'base' | 'head';

/** One commit of the branch: how the project looked then, compared with the merge base. */
export interface ReviewStep {
  commit: string;
  subject: string;
  /** Changed nodes by id. Ids that head does not know are left as they are. */
  nodes: Record<string, { status: NodeChange['status']; loc: number }>;
  /** Changed links between modules and between files: `from\nto`. */
  links: Record<string, EdgeChange['status']>;
}

/** More commits than this are thinned out: each one has to be unpacked and scanned. */
export const MAX_STEPS = 24;

const thinOut = <T>(items: T[], limit: number): T[] =>
  items.length <= limit
    ? items
    : Array.from({ length: limit }, (_, index) =>
        items[Math.round((index * (items.length - 1)) / (limit - 1))]!,
      );

/** Compares two versions of a repository and keeps what is needed for a closer look. */
export function openReview(path: string, options: ReviewOptions = {}) {
  const { base = 'main', head = 'HEAD' } = options;
  const root = resolve(path);
  const repository = openRepository(root, options.cacheFolder);
  const baseCommit = repository.resolveCommit(base);
  const headCommit = repository.resolveCommit(head);
  const mergeBase = repository.mergeBase(baseCommit, headCommit);
  const oldRoot = repository.unpack(mergeBase);
  const newRoot = repository.unpack(headCommit);

  // One config and one set of exclusions for both sides: changing them is not a change of code.
  const config = loadConfig(options.config ?? join(newRoot, CONFIG_FILE));
  const { preset, rules, exceptions, entries } = config;
  const fallbackName = basename(root);
  const before = scan(oldRoot, { preset, fallbackName, exclusionsFrom: newRoot, entries });
  const after = scan(newRoot, { preset, fallbackName, entries });
  const ownRules = walk(oldRoot).rules;
  const headRules = walk(newRoot).rules;

  const files = repository.changedFiles(mergeBase, headCommit);
  const moves = detectMoves(before, after, toRenames(files));
  const checked = checkGraph(after, rules, exceptions);

  const known = new Set([...before.nodes, ...after.nodes].map((node) => node.id));
  const inGraph = ({ path: to, from = to }: FileStatus): boolean =>
    known.has(nodeId('file', from)) || known.has(nodeId('file', to));

  const result = reviewSchema.parse({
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

  const commits = repository.commits(mergeBase, headCommit);
  const versions = {
    base: { sha: mergeBase, folder: oldRoot, graph: before },
    head: { sha: headCommit, folder: newRoot, graph: after },
  };

  /** Text of a file of the graph with plain line ends, null for any other path. */
  const readFile = (side: Side, file: string): string | null => {
    const { folder, graph } = versions[side];
    const isKnown = graph.nodes.some((node) => node.kind === 'file' && node.path === file);
    // Git on Windows may unpack files with CRLF, while the difference comes with LF.
    return isKnown ? readFileSync(join(folder, file), 'utf8').replaceAll('\r\n', '\n') : null;
  };

  const importsOf = (side: Side, file: string): ImportSite[] => {
    const source = readFile(side, file);
    return source === null ? [] : importSites(versions[side].folder, file, source);
  };

  /** Both paths have to be in the graph: `from` in base, `to` in head. */
  const diffLines = (from: string, to: string): DiffLine[] =>
    readFile('base', from) === null || readFile('head', to) === null
      ? []
      : repository.diffFile({ sha: mergeBase, path: from }, { sha: headCommit, path: to });

  /** Changes of a file that is outside of the graph, null when the branch does not change it. */
  const patchOf = (file: string): string | null => {
    const change = files.find((item) => item.path === file);
    if (!change || inGraph(change)) return null;
    const paths = change.from === undefined ? [file] : [change.from, file];
    return repository.patch(mergeBase, headCommit, paths);
  };

  /** The state after every commit. Slow the first time: each commit is unpacked and scanned. */
  const steps = async (): Promise<ReviewStep[]> => {
    const result: ReviewStep[] = [];
    for (const { sha, subject } of thinOut(commits, MAX_STEPS)) {
      // Everything below blocks, so let other requests in between.
      await new Promise((done) => setImmediate(done));
      const graph =
        sha === headCommit
          ? after
          : scan(repository.unpack(sha), { preset, fallbackName, exclusionsFrom: newRoot, entries });
      const renames = toRenames(repository.changedFiles(mergeBase, sha));
      const diff = diffGraphs(before, graph, detectMoves(before, graph, renames));
      result.push({
        commit: sha,
        subject,
        nodes: Object.fromEntries(
          [...diff.nodes, ...diff.elements].map(({ id, status, after: now }) => [
            id,
            { status, loc: now?.loc ?? 0 },
          ]),
        ),
        links: Object.fromEntries(
          [...diff.edges.modules, ...diff.edges.files, ...diff.elementLinks, ...diff.elementUses].map(
            ({ from, to, status }) => [`${from}\n${to}`, status],
          ),
        ),
      });
    }
    return result;
  };

  return { review: result, config, base: before, commits, steps, readFile, importsOf, diffLines, patchOf };
}
export type OpenedReview = ReturnType<typeof openReview>;

/** Compares two versions of a repository. The repository itself is only read. */
export const review = (path: string, options: ReviewOptions = {}): Review =>
  openReview(path, options).review;
