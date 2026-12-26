/** What the scene draws. It knows floors, blocks and links, but nothing about reviews or FSD. */

export type Status = 'added' | 'changed' | 'removed' | 'moved';

/** Code that the application never reaches. Levels: 3 nobody uses it, 2 a chain breaks here, 1 others like it do. */
export interface Dead {
  levels: number[];
  /** The highest of them. */
  level: number;
  /** Short word next to the name. */
  word: string;
  /** The word tells about something special, so it has a frame. */
  isTag: boolean;
  isMaybe: boolean;
  /** The way to the application is cut right here. */
  isCut: boolean;
}

export interface DeadLink {
  /** Of the dead ends that it starts at. */
  levels: number[];
  /** It leads to a dead end too. */
  isWhole: boolean;
}

export interface SceneFloor {
  id: string;
  label: string;
  /** Second line of the label. */
  note: string;
  /** Stands on top of the trunk instead of around it. */
  core: boolean;
  /** Neighbours of the opened module: blocks without branches. */
  detached: boolean;
  canEnter: boolean;
  canAdd: boolean;
}

export interface SceneSlab {
  id: string;
  /** Lines of code. */
  before: number;
  after: number;
  status: Status | null;
  /** Level, when this part is a dead end. */
  dead?: number | undefined;
}

export interface SceneBlock {
  id: string;
  label: string;
  floor: string;
  slabs: SceneSlab[];
  status: Status | null;
  /** Id of the ghost that marks the old place of a moved block. */
  movedFrom: string | null;
  /** Only an outline at the old place of a moved block. */
  ghost: boolean;
  /** What the button offers when the camera is close. */
  action: 'enter' | 'open' | null;
  dead: Dead | null;
}

export interface SceneLink {
  id: string;
  from: string;
  to: string;
  imports: number;
  status: 'added' | 'removed' | null;
  /** Breaks a rule or is a part of a cycle. */
  bad: boolean;
  /** Not an import, but the way of a moved block. */
  move: boolean;
  dead: DeadLink | null;
}

export interface SceneModel {
  /** The top floor first. */
  floors: SceneFloor[];
  blocks: SceneBlock[];
  links: SceneLink[];
  /** Every link is shown at all times: for levels that have few of them. */
  showAllLinks: boolean;
  /** Smallest number of lines that one unit of height may stand for. */
  linesPerUnit: number;
}

/** State between base (time 0) and head (time 1). */
export interface Timeline {
  /** 0: as in base, 1: as in head. */
  block: (block: Pick<SceneBlock, 'id' | 'status' | 'ghost'>, time: number) => number;
  slab: (slab: SceneSlab, block: SceneBlock, time: number) => { lines: number; change: number };
  link: (link: Pick<SceneLink, 'id' | 'to' | 'status' | 'move'>, time: number) => number;
}

export type ViewAngle = 'flat' | 'normal' | 'front' | 'top';

export interface SceneState {
  time: number;
  flat: boolean;
  selected: string | null;
  /** Ids that match the search, or null when there is no search. */
  found: ReadonlySet<string> | null;
  /** Only this floor is bright. */
  floor: string | null;
  lens: 'diff' | 'rules' | 'dead';
  /** Only dead ends of this level are bright. */
  band: number | null;
  allLinks: boolean;
  onlyChanged: boolean;
  /** 1 is the normal distance. */
  spread: number;
  rise: number;
  /** Choosing the other end of a new link: a click does not select. */
  linking: boolean;
}

export type Offer = { kind: 'up' } | { kind: 'enter' | 'open'; id: string };

export interface SceneEvents {
  onPick: (id: string | null) => void;
  onEnter: (id: string) => void;
  onFloor: (id: string) => void;
  onAdd: (floor: string) => void;
  /** Something to go to, after the person has zoomed. */
  onOffer: (offer: Offer | null) => void;
  /** The person has turned the tree, so no preset angle applies any more. */
  onTurn: () => void;
}
