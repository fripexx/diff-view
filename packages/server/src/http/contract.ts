/** What the server and the screen say to each other. */
import type { Branch, Commit, DiffLine, ImportSite, Review, ReviewStep } from '@archview/analyzer';
import type { Rule } from '@archview/core';

export interface ProjectInfo {
  name: string;
  /** What to compare when the address of the page does not say. */
  base: string;
  head: string;
}

export interface BranchInfo extends Branch {
  /** All its commits are in the base already. */
  merged: boolean;
}

export interface BranchList {
  base: string;
  branches: BranchInfo[];
}

export interface ReviewData {
  /** Names the pair of compared commits in other requests. */
  id: string;
  /** The names that were asked for; `review.source` has what they were compared as. */
  base: string;
  head: string;
  /** The branch is merged, so it is compared with the base as it was before that. */
  merged: boolean;
  review: Review;
  rules: Pick<Rule, 'id' | 'title' | 'severity'>[];
  /** Names of layers, the top one first. */
  layers: string[];
  commits: Commit[];
}

export type Steps = ReviewStep[];

export interface FileVersion {
  path: string;
  text: string;
  imports: ImportSite[];
}

export interface FileData {
  /** Null when the file is not there on that side. */
  base: FileVersion | null;
  head: FileVersion | null;
  lines: DiffLine[];
}

export interface ApiError {
  error: string;
}
