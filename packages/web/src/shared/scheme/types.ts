import type { Status } from '@/shared/scene';
import type { IconName } from '@/shared/ui';

/** What the scheme shows. It knows columns, cards and links, but nothing about reviews or FSD. */

export interface SchemeText {
  text: string;
  /** Told by the code and not by a person, so it is in italics. */
  isGuess: boolean;
  /** Where the text is from. */
  source: string;
}

export interface SchemeRow {
  id: string;
  label: string;
  title: string;
  icon: IconName;
  /** Small text on the right. */
  figure: string;
  status: Status | null;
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
  status: Status | null;
  /** Null for a card. A frame holds rows, and links lead to them. */
  rows: SchemeRow[] | null;
}

export interface SchemeColumn {
  id: string;
  label: string;
  count: number;
  canSelect: boolean;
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
  bad: boolean;
  /** Leads to a frame or a row, so it waits until somebody asks for it. */
  quiet: boolean;
}

export interface SchemeModel {
  /** From left to right. */
  columns: SchemeColumn[];
  links: SchemeLink[];
}

export interface SchemeState {
  selected: string | null;
  hovered: string | null;
  /** Ids that match the search, or null when there is no search. */
  found: ReadonlySet<string> | null;
  /** Only this column is bright. */
  column: string | null;
  lens: 'diff' | 'rules';
  allLinks: boolean;
  /** Links between cards that nobody asks for. */
  plainLinks: boolean;
  onlyChanged: boolean;
}
