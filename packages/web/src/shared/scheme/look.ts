import type { Route } from './layout';
import type { SchemeLink, SchemeModel, SchemeState } from './types';

export interface ItemLook {
  isLit: boolean;
  isSelected: boolean;
  isShown: boolean;
}

export interface LinkLook {
  isShown: boolean;
  /** Belongs to what is selected or is under the pointer. */
  isOn: boolean;
  isDim: boolean;
}

export interface SchemeLook {
  items: ReadonlyMap<string, ItemLook>;
  links: ReadonlyMap<string, LinkLook>;
}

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

/** Decides what is bright and which lines are drawn. */
export function lookAtScheme(model: SchemeModel, state: SchemeState): SchemeLook {
  const { rows, frame } = indexRows(model);
  const group = (id: string | null): ReadonlySet<string> =>
    new Set(id === null ? [] : [id, ...(rows.get(id) ?? [])]);
  const known = new Set(
    model.columns.flatMap(({ items }) => items.flatMap(({ id }) => [id, ...(rows.get(id) ?? [])])),
  );
  const selected = group(state.selected !== null && known.has(state.selected) ? state.selected : null);
  const hovered = group(state.hovered);
  const touches = (ids: ReadonlySet<string>, { from, to }: SchemeLink): boolean =>
    ids.has(from) || ids.has(to);

  const near = new Set(selected);
  if (selected.size > 0) {
    for (const link of model.links) if (touches(selected, link)) near.add(link.from).add(link.to);
  }
  const troubled = new Set(
    model.links.filter((link) => link.bad).flatMap(({ from, to }) => [from, to]),
  );
  const isLit = (id: string, column: string): boolean => {
    if (selected.size > 0) return near.has(id);
    if (state.found) return state.found.has(id);
    if (state.column !== null) return state.column === column;
    return state.lens !== 'rules' || troubled.has(id);
  };

  const items = new Map<string, ItemLook>();
  for (const column of model.columns) {
    for (const { id, rows: own } of column.items) {
      const look = (one: string): ItemLook => ({
        isLit: isLit(one, column.id),
        isSelected: one === state.selected,
        isShown: true,
      });
      for (const row of own ?? []) items.set(row.id, look(row.id));
      const isAnyRowLit = own?.some((row) => items.get(row.id)?.isLit) ?? false;
      const mine = look(id);
      items.set(id, { ...mine, isLit: mine.isLit || isAnyRowLit });
    }
  }
  // The frame of a row that is lit stays readable, but the other rows do not light up with it.
  for (const id of near) {
    const parent = items.get(frame.get(id) ?? '');
    if (parent) parent.isLit = true;
  }

  const links = new Map<string, LinkLook>();
  for (const link of model.links) {
    const isOn = touches(selected, link) || touches(hovered, link);
    const isUsual = state.allLinks || (state.plainLinks && !link.quiet);
    const ends = [items.get(link.from), items.get(link.to)];
    const isDim =
      selected.size > 0 || hovered.size > 0 ? !isOn : !ends.every((end) => end?.isLit === true);
    links.set(link.id, { isShown: link.bad || isOn || isUsual, isOn, isDim });
  }
  return { items, links };
}

export interface LinkLabel {
  id: string;
  text: string;
  x: number;
  y: number;
}

const LABEL = { width: 70, height: 17 };

/** Names the links that are in the centre of attention, without covering one name by another. */
export function placeLabels(
  links: readonly SchemeLink[],
  { links: looks }: SchemeLook,
  routes: ReadonlyMap<string, Route>,
  { selected, hovered }: Pick<SchemeState, 'selected' | 'hovered'>,
): LinkLabel[] {
  const wanted = links.flatMap((link): LinkLabel[] => {
    const look = looks.get(link.id);
    const route = routes.get(link.id);
    if (!route || !look?.isShown || look.isDim || !(look.isOn || link.bad)) return [];
    // Many lines may come to one place, but there each of them is seen best at its start.
    const isTarget = link.to === (selected ?? hovered);
    const { x, y } = route.labels[isTarget ? 'start' : 'end'];
    return [{ id: link.id, text: textOf(link), x, y: y + 4 }];
  });
  wanted.sort((a, b) => a.y - b.y);
  const placed: LinkLabel[] = [];
  for (const label of wanted) {
    let { y } = label;
    for (const other of placed) {
      const isClose = Math.abs(other.x - label.x) < LABEL.width && y - other.y < LABEL.height;
      if (isClose) y = Math.max(y, other.y + LABEL.height);
    }
    placed.push({ ...label, y });
  }
  return placed;
}

const textOf = ({ name, imports, bad }: SchemeLink): string =>
  bad ? 'порушення' : `${name === '' ? '' : `${name} · `}${imports}`;
