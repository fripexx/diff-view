/** What the server and the screen say to each other. */
import type { Branch, Commit, DiffLine, ImportSite, Review, ReviewStep } from '@archview/analyzer';
import type { Operation, PlanComparison, Rule } from '@archview/core';
import type { DesignBase, LinkTarget, PlanInfo } from '../design/design.js';
import type { Draft } from '../design/store.js';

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

/** What a person or an agent can do with the draft. */
export type DraftAction =
  | { type: 'apply'; operations: Operation[] }
  | { type: 'undo' | 'redo' | 'clear' }
  | { type: 'open'; base: DesignBase }
  | { type: 'open-plan'; plan: number }
  /** Text of a spec.yaml from anywhere. */
  | { type: 'import-plan'; text: string };

export interface PresetInfo {
  name: string;
  layers: string[];
}

export interface DraftData {
  /** Grows with every change, also with those made outside of this page. */
  revision: number;
  base: Draft['base'];
  operations: Operation[];
  canUndo: boolean;
  canRedo: boolean;
  /** Steps that were left out, because the project has changed. */
  dropped: Operation[];
  savedAs: number | null;
  /** The draft as if it were a branch, so it is shown by the same tree. */
  review: ReviewData;
}

export type Targets = LinkTarget[];

export interface PlanData extends PlanInfo {
  text: string;
  /** Where it is saved. */
  file: string;
}

export interface PlanList {
  plans: PlanInfo[];
  /** Styles that a new project can start with. */
  presets: PresetInfo[];
}

/** How the screen should look. What is not named stays as it is. */
export interface ScreenView {
  /** `2d` and `3d` are old names of `floors` and `tree`. */
  view?: 'tree' | 'floors' | 'scheme' | '2d' | '3d' | undefined;
  mode?: 'review' | 'design' | undefined;
  links?: 'all' | 'usual' | undefined;
  highlight?: 'changes' | 'violations' | 'dead-ends' | undefined;
  /** Where allowed links of the scheme go. */
  direction?: 'right' | 'left' | 'down' | 'up' | undefined;
  /** Heights of cards of the scheme show lines of code. */
  weight?: 'on' | 'off' | undefined;
  /** Name like `features/share`; null selects nothing. */
  module?: string | null | undefined;
  file?: string | undefined;
}

export interface ScreenRequest {
  /** Which project is meant, so a wrong port does not change another screen. */
  project: string;
  view: ScreenView;
}

export interface ScreenAnswer {
  /** How many open pages have got the request. */
  screens: number;
}

export type { LinkTarget, PlanComparison, PlanInfo };

export interface ApiError {
  error: string;
}
