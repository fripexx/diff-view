import {
  openRepository,
  openReview,
  type DiffLine,
  type OpenedReview,
  type ReviewOptions,
  type Side,
} from '@archview/analyzer';
import type { BranchList, FileData, FileVersion, ReviewData, Steps } from './contract.js';

/** Scanned versions are kept in memory; more pairs than this are dropped, the oldest first. */
const MAX_OPEN = 6;

interface Entry {
  opened: OpenedReview;
  steps?: Promise<Steps>;
}

const splitLines = (text: string): string[] => text.replace(/\r?\n$/, '').split(/\r?\n/);

/** Reviews of one repository, opened on request. */
export function createReviews(
  path: string,
  options: Pick<ReviewOptions, 'config' | 'cacheFolder'> = {},
) {
  const repository = openRepository(path, options.cacheFolder);
  const entries = new Map<string, Entry>();

  const open = (base: string, head: string): { id: string; entry: Entry; merged: boolean } => {
    let opened = openReview(path, { ...options, base, head });
    const { beforeMerge } = opened.review.source;
    if (beforeMerge !== null) opened = openReview(path, { ...options, base: beforeMerge, head });
    const { mergeBase, head: headRef } = opened.review.source;
    const id = `${mergeBase}-${headRef.commit}`;
    const entry = entries.get(id) ?? { opened };
    entries.delete(id);
    entries.set(id, entry);
    for (const oldest of entries.keys()) {
      if (entries.size <= MAX_OPEN) break;
      entries.delete(oldest);
    }
    return { id, entry, merged: beforeMerge !== null };
  };

  /** One version on its own. */
  const openCommit = (commit: string): OpenedReview =>
    entries.get(`${commit}-${commit}`)?.opened ?? open(commit, commit).entry.opened;

  return {
    openCommit,
    /** Null for a pair that was never opened. */
    opened: (id: string): OpenedReview | null => entries.get(id)?.opened ?? null,

    /** Every version that is in memory. */
    all: (): OpenedReview[] => [...entries.values()].map((entry) => entry.opened),

    /** `HEAD` when no branch is checked out. */
    currentBranch: repository.currentBranch,

    branches(base: string): BranchList {
      const merged = repository.mergedInto(repository.resolveCommit(base));
      return {
        base,
        branches: repository
          .branches()
          .map((branch) => ({ ...branch, merged: merged.has(branch.name) })),
      };
    },

    review(base: string, head: string): ReviewData {
      const { id, entry, merged } = open(base, head);
      const { review, config, commits } = entry.opened;
      return {
        id,
        base,
        head,
        merged,
        review,
        commits,
        rules: config.rules.map(({ id: rule, title, severity }) => ({ id: rule, title, severity })),
        layers: config.preset.layers.map((layer) => layer.name),
      };
    },

    /** Null for a pair that was never opened. */
    steps(id: string): Promise<Steps> | null {
      const entry = entries.get(id);
      if (!entry) return null;
      entry.steps ??= entry.opened.steps();
      return entry.steps;
    },

    /** Null for anything but a file of the graph in one of the two versions. */
    file(id: string, file: string): FileData | null {
      const opened = entries.get(id)?.opened;
      if (!opened) return null;
      const change = opened.review.diff.nodes.find((node) => node.id === `file:${file}`);
      const version = (side: Side, at: string | undefined): FileVersion | null => {
        const text = at === undefined ? null : opened.readFile(side, at);
        if (at === undefined || text === null) return null;
        return { path: at, text, imports: opened.importsOf(side, at) };
      };
      const base = version('base', change ? change.before?.path : file);
      const head = version('head', change ? change.after?.path : file);
      const only = (text: string, type: DiffLine['type']): DiffLine[] =>
        splitLines(text).map((line) => ({ type, text: line }));

      if (base && head) {
        const lines = change?.contentChanged ? opened.diffLines(base.path, head.path) : [];
        return { base, head, lines: lines.length > 0 ? lines : only(head.text, 'same') };
      }
      if (head) return { base, head, lines: only(head.text, 'added') };
      if (base) return { base, head, lines: only(base.text, 'removed') };
      return null;
    },
  };
}
export type Reviews = ReturnType<typeof createReviews>;
