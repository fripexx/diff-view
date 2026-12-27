import type { Route } from './route';
import type { SchemeItem, SchemeLink, SchemeModel, SchemeRow, SchemeState } from './types';
import type { Status } from '@/shared/scene';

export interface ItemLook {
  isLit: boolean;
  isSelected: boolean;
  isShown: boolean;
  /** Uses something that it must not use. */
  isBad: boolean;
  /** What has happened to it by now; `was` is the old place of a moved item. */
  mark: Status | 'was' | null;
  /** The mark also has a sign and tells about the change in words. */
  isTold: boolean;
  /** Level of a dead end, when they are highlighted. */
  dead: number | null;
  /** The way to the application is cut here, and the cut is drawn. */
  isCut: boolean;
}

export type LinkTone = 'added' | 'removed' | 'moved' | 'bad' | 'dead';

export interface LinkLook {
  isShown: boolean;
  /** Belongs to what is selected or is under the pointer. */
  isOn: boolean;
  isDim: boolean;
  /** Null for a usual link. */
  tone: LinkTone | null;
}

export interface SchemeLook {
  items: ReadonlyMap<string, ItemLook>;
  links: ReadonlyMap<string, LinkLook>;
}

/** Shares of the way from base to head: when something has come, and when it has settled. */
const COME = 0.3;
const SETTLED = 0.8;

/** Frames with their rows, and rows with their frames. */
function indexRows({ columns }: SchemeModel) {
  const rows = new Map<string, string[]>();
  const frame = new Map<string, string>();
  for (const item of columns.flatMap((column) => column.items)) {
    if (item.rows === null) continue;
    rows.set(item.id, item.rows.map((row) => row.id));
    for (const row of item.rows) frame.set(row.id, item.id);
  }
  return { rows, frame };
}

type Entry = Pick<SchemeItem | SchemeRow, 'id' | 'status' | 'ghost' | 'dead'>;

/** Decides what is bright, what is marked and which lines are drawn. */
export function lookAtScheme(model: SchemeModel, state: SchemeState): SchemeLook {
  const { rows, frame } = indexRows(model);
  const { time, timeline, lens, band } = state;
  const isDiff = lens === 'diff';
  const isDead = lens === 'dead';
  const entries = new Map<string, Entry>(
    model.columns.flatMap(({ items }) =>
      items.flatMap((item) => [item, ...(item.rows ?? [])].map((one) => [one.id, one] as const)),
    ),
  );
  const group = (id: string | null): ReadonlySet<string> =>
    new Set(id === null ? [] : [id, ...(rows.get(id) ?? [])]);
  const selected = group(entries.has(state.selected ?? '') ? state.selected : null);
  const hovered = group(state.hovered);
  const touches = (ids: ReadonlySet<string>, { from, to }: SchemeLink): boolean =>
    ids.has(from) || ids.has(to);

  // What is there at this moment. Removed things stay, but new ones have to come first.
  const come = new Map(
    [...entries.values()].map((entry) => [entry.id, timeline.block(entry, time) > COME]),
  );
  const isPresent = ({ id, status, ghost }: Entry): boolean =>
    ghost || status === 'added' || status === 'moved' ? come.get(id) === true : true;
  const kept = state.onlyChanged ? changedOnly(model, entries) : null;
  const present = new Set(
    [...entries.values()]
      .filter((entry) => isPresent(entry) && (kept === null || kept.has(entry.id)))
      .map(({ id }) => id),
  );
  const progress = new Map(model.links.map((link) => [link.id, timeline.link(link, time)]));
  const isBorn = ({ id, status, move }: SchemeLink): boolean =>
    status === 'added' || move ? (progress.get(id) ?? 1) > COME : true;
  const current = model.links.filter((link) => isBorn(link));

  const near = new Set(selected);
  if (selected.size > 0) {
    for (const link of current) if (touches(selected, link)) near.add(link.from).add(link.to);
  }
  const isInBand = (levels: readonly number[] | undefined): boolean =>
    levels !== undefined && (band === null || levels.includes(band));
  // With no dead ends there is nothing to bring forward, so nothing fades.
  const isPale =
    isDead && model.isWhole && [...entries.values()].some((entry) => entry.dead !== null);
  const bad = isDead ? [] : current.filter((link) => link.bad);
  const troubled = new Set(bad.flatMap(({ from, to }) => [from, to]));
  const guilty = new Set(time > SETTLED ? bad.map(({ from }) => from) : []);
  const isLit = ({ id, dead }: Entry, column: string): boolean => {
    if (selected.size > 0) return near.has(id);
    if (state.found) return state.found.has(id);
    const isHere = state.column === null || state.column === column;
    if (isDead && band !== null) return isHere && isInBand(dead?.levels);
    if (state.column !== null) return isHere;
    if (isDead) return !isPale || dead !== null;
    return isDiff || troubled.has(id);
  };
  const markOf = ({ id, status, ghost }: Entry): ItemLook['mark'] => {
    if (come.get(id) !== true || !(isDiff || ghost || status === 'removed')) return null;
    return ghost ? 'was' : status;
  };

  const items = new Map<string, ItemLook>();
  for (const column of model.columns) {
    for (const item of column.items) {
      const look = (entry: Entry): ItemLook => {
        const mark = markOf(entry);
        const isBright = isLit(entry, column.id);
        const isAsked = selected.size === 0 || selected.has(entry.id);
        return {
          ...{ mark, isTold: isDiff && mark !== null, isLit: isBright },
          dead: isDead ? (entry.dead?.level ?? null) : null,
          isCut: isDead && isBright && isAsked && present.has(entry.id) && entry.dead?.isCut === true,
          isSelected: entry.id === state.selected,
          isBad: guilty.has(entry.id),
          isShown: present.has(entry.id),
        };
      };
      const own = (item.rows ?? []).map((row) => [row.id, look(row)] as const);
      for (const [id, one] of own) items.set(id, one);
      const mine = look(item);
      items.set(item.id, {
        ...mine,
        isLit: mine.isLit || own.some(([, one]) => one.isLit),
        isShown: mine.isShown || own.some(([, one]) => one.isShown),
      });
    }
  }
  // The frame of a row that is lit stays readable, but the other rows do not light up with it.
  for (const id of near) {
    const parent = items.get(frame.get(id) ?? '');
    if (parent) parent.isLit = true;
  }

  const links = new Map<string, LinkLook>();
  for (const link of model.links) {
    const { id, status } = link;
    let tone: LinkTone | null = null;
    if (isDead) tone = link.dead && !link.move ? 'dead' : null;
    else if (link.bad) tone = 'bad';
    else if (!isDiff) tone = null;
    else if (link.move) tone = 'moved';
    else if (status === 'added' || (progress.get(id) ?? 1) > COME) tone = status;
    const isOn = touches(selected, link) || touches(hovered, link);
    const isUsual = state.allLinks || (state.plainLinks && !link.quiet);
    const ends = [items.get(link.from), items.get(link.to)];
    let isDim = !ends.every((end) => end?.isLit === true);
    if (selected.size > 0) isDim = !isOn;
    else if (hovered.size > 0) isDim = !isOn && tone === null;
    links.set(id, {
      ...{ isOn, isDim, tone },
      isShown:
        isBorn(link) &&
        ends.every((end) => end?.isShown === true) &&
        ((tone === 'dead' ? isInBand(link.dead?.levels) : tone !== null) ||
          isOn ||
          (isUsual && !link.move)),
    });
  }
  return { items, links };
}

/** What the branch touches, together with its neighbours. */
function changedOnly({ links }: SchemeModel, entries: ReadonlyMap<string, Entry>): Set<string> {
  const isChanged = (id: string): boolean => {
    const entry = entries.get(id);
    return entry !== undefined && entry.status !== null && !entry.ghost;
  };
  const result = new Set(
    [...entries.values()].filter(({ status }) => status !== null).map(({ id }) => id),
  );
  for (const { from, to } of links) {
    if (isChanged(from)) result.add(to);
    if (isChanged(to)) result.add(from);
  }
  return result;
}

export interface LinkLabel {
  id: string;
  text: string;
  tone: LinkTone | null;
  x: number;
  y: number;
}

const LABEL = { width: 70, height: 17 };
/** In rows many lines come to one gap side by side. */
const ROW_LABEL = 84;

/** Names the links that are in the centre of attention, without covering one name by another. */
export function placeLabels(
  links: readonly SchemeLink[],
  { links: looks }: SchemeLook,
  routes: ReadonlyMap<string, Route>,
  { selected, hovered }: Pick<SchemeState, 'selected' | 'hovered'>,
  inRows = false,
): LinkLabel[] {
  const width = inRows ? ROW_LABEL : LABEL.width;
  const wanted = links.flatMap((link): LinkLabel[] => {
    const look = looks.get(link.id);
    const route = routes.get(link.id);
    if (!route || !look?.isShown || look.isDim || !(look.isOn || look.tone !== null)) return [];
    // Many lines may come to one place, but there each of them is seen best at its start.
    const isTarget = link.to === (selected ?? hovered);
    const { x, y } = route.labels[isTarget ? 'start' : 'end'];
    const text = textOf(link, look);
    return text === '' ? [] : [{ id: link.id, text, tone: look.tone, x, y: y + 4 }];
  });
  wanted.sort((a, b) => a.y - b.y);
  const placed: LinkLabel[] = [];
  for (const label of wanted) {
    let { y } = label;
    for (const other of placed) {
      const isClose = Math.abs(other.x - label.x) < width && y - other.y < LABEL.height;
      if (isClose) y = Math.max(y, other.y + LABEL.height);
    }
    placed.push({ ...label, y });
  }
  return placed;
}

function textOf({ name, imports, cycle }: SchemeLink, { tone }: LinkLook): string {
  if (tone === 'bad') return cycle ? 'цикл' : 'порушення';
  if (tone === 'moved') return 'переміщено';
  if (tone === 'removed') return 'прибрано';
  if (tone === 'dead') return name;
  const what = name === '' && tone === 'added' ? 'новий' : name;
  return what === '' ? String(imports) : `${what} · ${imports}`;
}
