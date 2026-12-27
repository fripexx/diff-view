import type { Dead, DeadLink, SceneState, Status, Timeline } from '@/shared/scene';
import type { IconName } from '@/shared/ui';

/** What the scheme shows. It knows columns, cards and links, but nothing about reviews or FSD. */

export interface SchemeText {
  text: string;
  /** Told by the code and not by a person, so it is in italics. */
  isGuess: boolean;
  /** Where the text is from. */
  source: string;
}

/** Lines of code in both versions. */
export interface SchemeWeight {
  before: number;
  after: number;
}

/** Lines of code that are compared with each other; whoever is not here has nothing to compare. */
export interface Weights {
  lines: ReadonlyMap<string, number>;
  /** Pixels of height for a square root of a line. */
  step: number;
}

export interface SchemeRow {
  id: string;
  label: string;
  title: string;
  icon: IconName;
  /** Small text on the right. */
  figure: string;
  weight: SchemeWeight | null;
  status: Status | null;
  dead: Dead | null;
  ghost: false;
}

export interface SchemeItem {
  id: string;
  label: string;
  title: string;
  icon: IconName;
  /** Number of the colour, usually the place of the layer. */
  color: string;
  description: SchemeText;
  figure: string;
  /** What has happened to it, in place of the figure. */
  change: string;
  /** Null for neighbours: their size would make everything else here look small. */
  weight: SchemeWeight | null;
  status: Status | null;
  /** For a frame it sums up the rows. */
  dead: Dead | null;
  /** Only marks the old place of a moved item. */
  ghost: boolean;
  /** Null for a card. A frame holds rows, and links lead to them. */
  rows: SchemeRow[] | null;
}

export interface SchemeColumn {
  id: string;
  label: string;
  count: number;
  canSelect: boolean;
  /** A new card may be added here. */
  canAdd: boolean;
  items: SchemeItem[];
}

export interface SchemeLink {
  id: string;
  /** Ids of items or rows. */
  from: string;
  to: string;
  imports: number;
  /** What exactly is used; it is empty for cards. */
  name: string;
  status: 'added' | 'removed' | null;
  /** Breaks a rule or is a part of a cycle. */
  bad: boolean;
  /** Takes part in a cycle and breaks nothing else. */
  cycle: boolean;
  /** Not an import, but the way of a moved item. */
  move: boolean;
  dead: DeadLink | null;
  /** Leads to a frame or a row, so it waits until somebody asks for it. */
  quiet: boolean;
}

export interface SchemeModel {
  /** Layers in their order: the first one uses the next ones. */
  columns: SchemeColumn[];
  links: SchemeLink[];
  /** The whole application: here a highlight makes everything else pale. */
  isWhole: boolean;
}

export interface SchemeState {
  selected: string | null;
  hovered: string | null;
  /** Ids that match the search, or null when there is no search. */
  found: ReadonlySet<string> | null;
  /** Only this column is bright. */
  column: string | null;
  lens: SceneState['lens'];
  /** Only dead ends of this level are bright. */
  band: number | null;
  /** From base, 0, to head, 1. */
  time: number;
  timeline: Pick<Timeline, 'block' | 'link'>;
  allLinks: boolean;
  /** Links between cards that nobody asks for. */
  plainLinks: boolean;
  onlyChanged: boolean;
}
