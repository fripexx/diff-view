import { create } from 'zustand';
import { readLook, writeLook, type View } from './address';
import type { Offer, SceneState, ViewAngle } from '@/shared/scene';
import { DIRECTIONS, type Direction } from '@/shared/scheme';

export type Place =
  | { kind: 'application' }
  | { kind: 'layer'; id: string }
  /** Inside of a module, or of an element of the shared layer. */
  | { kind: 'module'; id: string };
export type PanelTab = 'summary' | 'problems' | 'dead' | 'files';
/** What the panel shows first with a highlight. */
const TAB_OF = { diff: 'summary', rules: 'problems', dead: 'dead' } as const;
export type ModuleTab = 'files' | 'links' | 'about';
export type FileTab = 'code' | 'diff' | 'info';

export interface OpenedFile {
  id: string;
  /** Line of head to show at once. */
  line: number | null;
}

/** `design` changes a draft, `review` compares branches. */
export type Mode = 'design' | 'review';

export interface ExploreState {
  mode: Mode;
  /** What the tree shows; the address of the page follows it. */
  place: Place;
  /** Block of the scene: a module, or a file inside a module. */
  selected: string | null;
  /** The block was chosen by opening a folder, so the panel keeps showing the folders. */
  isPeeking: boolean;
  /** Its code is open in the panel. */
  file: OpenedFile | null;
  tab: PanelTab;
  moduleTab: ModuleTab;
  fileTab: FileTab;
  openFolders: ReadonlySet<string>;
  query: string;
  lens: SceneState['lens'];
  /** Only this kind of dead ends stays bright. */
  band: SceneState['band'];
  onlyChanged: boolean;
  allLinks: boolean;
  view: View;
  /** Of the tree and the floors. Null after the person has turned the tree. */
  angle: ViewAngle | null;
  spread: number;
  rise: number;
  scheme: SchemeSettings;
  /** Grows when the scheme has to be shown as a whole again. */
  fitRequest: number;
  time: number;
  isPlaying: boolean;
  isPanelOpen: boolean;
  offer: Offer | null;
  /** Module the camera is diving into before its level opens. */
  entering: string | null;
}

/** How the scheme looks. Its distances have nothing to do with those of the tree. */
export interface SchemeSettings {
  /** 1 is the normal distance. */
  cards: number;
  columns: number;
  descriptions: boolean;
  /** Links between modules that nobody has asked for. */
  plainLinks: boolean;
  /** Where allowed links go. */
  direction: Direction;
  /** Heights of cards show lines of code. */
  weight: boolean;
}

const SCHEME_KEY = 'archview-scheme';
const NORMAL_SCHEME: SchemeSettings = {
  ...{ cards: 1, columns: 1, descriptions: true, plainLinks: true },
  ...{ direction: 'right', weight: false },
};
/** Closer cards would touch each other. */
export const SCHEME_GAPS = { cards: { min: 1, max: 2 }, columns: { min: 0.9, max: 2 } };

function readScheme(): SchemeSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(SCHEME_KEY) ?? 'null') as SchemeSettings;
    const { cards, columns } = SCHEME_GAPS;
    const isFine =
      saved.cards >= cards.min &&
      saved.cards <= cards.max &&
      saved.columns >= columns.min &&
      saved.columns <= columns.max;
    if (isFine) {
      return {
        ...{ cards: saved.cards, columns: saved.columns },
        descriptions: saved.descriptions !== false,
        plainLinks: saved.plainLinks !== false,
        // It was not saved before there was a choice.
        direction: DIRECTIONS.find((name) => name === saved.direction) ?? 'right',
        weight: saved.weight === true,
      };
    }
  } catch {
    // The same as for the tree.
  }
  return NORMAL_SCHEME;
}

const GAPS_KEY = 'archview-gaps';
const NORMAL = { spread: 1, rise: 1 };

function readGaps(): typeof NORMAL {
  try {
    const { spread, rise } = JSON.parse(localStorage.getItem(GAPS_KEY) ?? 'null') as typeof NORMAL;
    if (spread >= 0.7 && spread <= 2.5 && rise >= 0.9 && rise <= 2.5) return { spread, rise };
  } catch {
    // Nothing was saved, or it is broken: the normal distances are fine.
  }
  return NORMAL;
}

function readMode(): Mode {
  return new URLSearchParams(location.search).get('mode') === 'design' ? 'design' : 'review';
}

const { direction, weight, ...look } = readLook(location.search);

export const useExplore = create<ExploreState>(() => ({
  mode: readMode(),
  place: { kind: 'application' },
  selected: null,
  isPeeking: false,
  file: null,
  tab: TAB_OF[look.lens],
  moduleTab: 'files',
  fileTab: 'diff',
  openFolders: new Set(),
  query: '',
  ...look,
  band: null,
  onlyChanged: false,
  angle: look.view === 'floors' ? 'flat' : 'normal',
  ...readGaps(),
  scheme: { ...readScheme(), ...(direction && { direction }), ...(weight !== null && { weight }) },
  fitRequest: 0,
  time: 1,
  isPlaying: false,
  isPanelOpen: true,
  offer: null,
  entering: null,
}));

const { setState: set, getState: get } = useExplore;

/** Also after the Back button: the look belongs to the person, not to a step of the history. */
export function keepLook(): void {
  const state = get();
  const { direction, weight } = state.scheme;
  const next = writeLook(location.search, { ...state, direction, weight });
  if (next === location.search) return;
  history.replaceState(null, '', `${location.pathname}${next}${location.hash}`);
}
useExplore.subscribe((state, before) => {
  const { view, allLinks, lens, scheme } = before;
  const isOther =
    state.view !== view ||
    state.allLinks !== allLinks ||
    state.lens !== lens ||
    state.scheme.direction !== scheme.direction ||
    state.scheme.weight !== scheme.weight;
  if (isOther) keepLook();
});

/** Levels are kept in the hash, so the Back button of the browser works. */
const toHash = (place: Place): string =>
  place.kind === 'application' ? '' : place.kind === 'layer' ? place.id : `module:${place.id}`;

export function parsePlace(hash: string): Place {
  const id = decodeURIComponent(hash.replace(/^#/, ''));
  if (id.startsWith('layer:')) return { kind: 'layer', id };
  if (id.startsWith('module:')) return { kind: 'module', id: id.slice('module:'.length) };
  return { kind: 'application' };
}

export const explore = {
  /** The mode is in the address too, so it survives a reload. */
  setMode(mode: Mode): void {
    if (get().mode === mode) return;
    const params = new URLSearchParams(location.search);
    if (mode === 'design') params.set('mode', mode);
    else params.delete('mode');
    history.pushState(null, '', `${location.pathname}?${params}`);
    explore.followMode();
  },

  followMode(): void {
    set({ mode: readMode(), lens: 'diff', band: null, tab: 'summary', time: 1, isPlaying: false });
    explore.follow();
  },

  /** Opens a level by changing the address; the state follows in `follow`. */
  goTo(place: Place, select: string | null = null): void {
    pendingSelection = select;
    const next = toHash(place);
    if (decodeURIComponent(location.hash.replace(/^#/, '')) === next) explore.follow();
    else location.hash = next;
  },

  follow(): void {
    const place = parsePlace(location.hash);
    set({
      ...{ place, band: null },
      selected: pendingSelection,
      ...{ isPeeking: false, file: null, query: '', offer: null, entering: null },
    });
    pendingSelection = null;
  },

  /** Opens a module after the camera has come close to its block. */
  enter(id: string): void {
    set({ entering: id });
  },

  up(): void {
    if (get().place.kind !== 'application') explore.goTo({ kind: 'application' });
  },

  /** A click on a block or on a row of the panel. */
  select(id: string | null): void {
    set({
      ...{ selected: id, isPeeking: false, file: null, query: '' },
      ...(id === null ? {} : { isPanelOpen: true }),
    });
  },

  /** Opens code in the panel. The block in the tree is `block`. */
  openFile(id: string, block: string | null, options: { line?: number; tab?: FileTab } = {}): void {
    set({
      file: { id, line: options.line ?? null },
      ...{ selected: block, isPeeking: true, query: '', isPanelOpen: true },
      ...(options.tab ? { fileTab: options.tab } : {}),
    });
  },

  /** Back from the code to where it was opened. */
  closeFile(): void {
    set(({ place, selected }) => ({
      file: null,
      ...(place.kind === 'module' ? { selected: null, isPeeking: false } : { selected }),
    }));
  },

  /** `block` is the module of the folder, when the folder is a module. */
  toggleFolder(key: string, block: string | null): void {
    set(({ openFolders, selected }) => {
      const next = new Set(openFolders);
      const isOpen = !next.delete(key);
      if (isOpen) next.add(key);
      if (block === null) return { openFolders: next };
      return {
        openFolders: next,
        isPeeking: true,
        selected: isOpen ? block : selected === block ? null : selected,
      };
    });
  },

  setLens(lens: SceneState['lens']): void {
    set({
      ...{ lens, band: null, selected: null, isPeeking: false, file: null },
      tab: TAB_OF[lens],
    });
  },

  /** The same kind again shows all of them. */
  setBand(band: number): void {
    set((state) => ({ band: state.band === band ? null : band, selected: null }));
  },

  setView(view: View): void {
    if (view === 'scheme') set({ view, offer: null });
    else explore.setAngle(view === 'floors' ? 'flat' : 'normal');
  },

  /** The floors are the tree unfolded, so an angle also tells which of the two is shown. */
  setAngle(angle: ViewAngle): void {
    set({ angle, view: angle === 'flat' ? 'floors' : 'tree' });
  },

  setGaps(gaps: Partial<typeof NORMAL>): void {
    set(gaps);
    const { spread, rise } = get();
    localStorage.setItem(GAPS_KEY, JSON.stringify({ spread, rise }));
  },
  resetGaps(): void {
    explore.setGaps(NORMAL);
  },

  setScheme(change: Partial<SchemeSettings>): void {
    set(({ scheme }) => ({ scheme: { ...scheme, ...change } }));
    localStorage.setItem(SCHEME_KEY, JSON.stringify(get().scheme));
  },

  /** Back to the normal distances, with everything in sight. */
  resetSchemeGaps(): void {
    explore.setScheme({ cards: 1, columns: 1 });
    set(({ fitRequest }) => ({ fitRequest: fitRequest + 1 }));
  },

  /** Moves to the next or the previous commit. */
  step(direction: 1 | -1, count: number): void {
    const at = get().time * count;
    const next = direction > 0 ? Math.floor(at + 0.01) + 1 : Math.ceil(at - 0.01) - 1;
    set({ isPlaying: false, time: Math.min(1, Math.max(0, next / count)) });
  },
};

/** Block to select once the level that is being opened is there. */
let pendingSelection: string | null = null;
