import type { DeadEnd as CoreDeadEnd, Entry } from '@archview/core';
import type { ReviewData } from '@archview/server';
import { plural, pluralWord } from '@/shared/lib';
import type { Dead, DeadLink } from '@/shared/scene';
import type { ElementLink, ProjectElement, ProjectFile, ProjectModule } from './project';

/** How far a dead end is from being used: 3 by nobody, 2 the chain breaks here, 1 by dead ends. */
export type DeadLevel = 1 | 2 | 3;

export interface DeadEnd {
  /** A module or an element of the shared layer. */
  id: string;
  short: string;
  /** The module itself, or the folder of the shared layer. */
  module: string;
  level: DeadLevel;
  /** Something that cannot be followed may still use it. */
  isMaybe: boolean;
  tag: { short: string; title: string } | null;
  /** Short paths of the dead ends that use it. */
  users: string[];
  isNew: boolean;
  /** Sentences that explain it. */
  reasons: string[];
  /** Why it became one, only for what the branch has added. */
  origin: string;
}

export interface DeadEnds {
  /** Where the application starts. Empty when that is unknown: then nothing else is told. */
  entries: Entry[];
  items: DeadEnd[];
  /** The one that a module, an element or a file belongs to. */
  at: (id: string) => DeadEnd | null;
  /** The same as a list; for a folder of the shared layer, all dead elements in it. */
  of: (id: string) => readonly DeadEnd[];
  /** Names of what the branch has brought back into use or removed. */
  resolved: string[];
  /** Used, but only for types. */
  typesOnly: ReadonlySet<string>;
  untraced: { path: string; line: number; text: string }[];
}

export const DEAD_TITLES: Record<DeadLevel, string> = {
  3: 'Ніхто не використовує',
  2: 'Ланцюжок обривається',
  1: 'Використовують лише тупики',
};
const LEVELS: Record<CoreDeadEnd['kind'], DeadLevel> = { unused: 3, broken: 2, 'dead-users': 1 };
const WORDS: Record<DeadLevel, string> = { 3: 'ніхто', 2: 'обрив', 1: 'через тупик' };

type Doubt = CoreDeadEnd['doubts'][number];
const DOUBTS: Record<Doubt['reason'], (path: string) => string> = {
  'whole-folder': (path) => `${path} імпортує всю папку одразу.`,
  'lost-name': (path) => `${path} бере імʼя, якого не знайдено в жодному файлі.`,
  pattern: (path) => `${path} збирає шлях імпорту під час роботи, і він може вести сюди.`,
  'runs-on-load': (path) => `${path} завантажує цей код, а він щось робить одразу.`,
  outside: (path) => `Його використовує ${path}, файл поза шарами.`,
};

const list = (names: readonly string[]): string =>
  names.length > 3 ? `${names.slice(0, 3).join(', ')} і ще ${names.length - 3}` : names.join(', ');

interface Input {
  data: ReviewData;
  modules: ReadonlyMap<string, ProjectModule>;
  elements: ReadonlyMap<string, ProjectElement>;
  files: ReadonlyMap<string, ProjectFile>;
  shorten: (path: string) => string;
  countUses: (id: string) => number;
}

export function collectDeadEnds(input: Input): DeadEnds {
  const { data, modules, elements, files, shorten, countUses } = input;
  const { deadEnds, deadEndChanges } = data.review.diff;
  const changes = new Map(deadEndChanges.map((change) => [change.id, change]));
  const shortOf = (id: string): string =>
    (elements.get(id) ?? modules.get(id))?.short ?? shorten(id.replace(/^\w+:/, ''));

  const items = deadEnds.items.flatMap((item): DeadEnd[] => {
    const { id, kind, isSure, doubts, tests } = item;
    const place = elements.get(id) ?? modules.get(id);
    if (!place) return [];
    const level = LEVELS[kind];
    const users = item.users.map(shortOf);
    const change = changes.get(id);
    const isNew = change?.status === 'new';

    const reasons: string[] = [];
    const uses = countUses(id);
    if (level === 3 && tests.length > 0) {
      reasons.push(
        `${pluralWord(tests.length, 'Імпортує', 'Імпортують', 'Імпортують')} лише ${list(tests.map(shorten))}. У застосунок цей код не потрапляє.`,
      );
    } else if (level === 3) reasons.push('Ніхто не використовує.');
    else if (level === 2) {
      reasons.push(
        `Має ${plural(uses, 'залежність', 'залежності', 'залежностей')}, але його ніхто не підключає.`,
      );
      if (tests.length > 0) reasons.push(`Є лише в тестах: ${list(tests.map(shorten))}.`);
    } else {
      const also = users.length > 1 ? 'а це теж тупики' : 'а це теж тупик';
      const verb = users.length > 1 ? 'Використовують' : 'Використовує';
      reasons.push(`${verb} лише ${list(users)}, ${also}.`);
    }
    if (!isSure) {
      reasons.push(
        ...doubts.slice(0, 3).map(({ reason, path }) => DOUBTS[reason](shorten(path))),
        ...(doubts.length === 0 ? ['Хтось із тих, хто його використовує, може бути потрібен.'] : []),
        'Перевірте вручну.',
      );
    }

    const lost = change?.lostUsers.map(shorten) ?? [];
    let origin = '';
    if (isNew && lost.length > 0) {
      origin = `${lost.length > 1 ? 'Його використовували' : 'Його використовував'} ${list(lost)}, але гілка це прибрала.`;
    } else if (isNew && place.status === 'added') origin = 'Новий код ще не підключили.';
    else if (isNew) origin = 'Те, що його використовує, стало тупиком у цій гілці.';

    let tag: DeadEnd['tag'] = null;
    if (!isSure) tag = { short: 'можливо', title: 'Можливо, не тупик' };
    else if (level !== 1 && tests.length > 0) tag = { short: 'тести', title: 'Лише в тестах' };
    return [
      {
        ...{ id, level, tag, users, isNew, reasons, origin, short: place.short },
        ...{ module: 'module' in place ? place.module : id, isMaybe: !isSure },
      },
    ];
  });
  const rank = ({ isMaybe, tag }: DeadEnd): number => (isMaybe ? 2 : tag ? 1 : 0);
  items.sort(
    (a, b) => rank(a) - rank(b) || b.level - a.level || (a.short < b.short ? -1 : 1),
  );

  const exact = new Map(items.map((item) => [item.id, item]));
  const folders = new Map<string, DeadEnd[]>();
  for (const { id, module } of files.values()) {
    const item = exact.get(module ?? '');
    if (item) exact.set(id, item);
  }
  for (const item of items) {
    if (item.module === item.id) continue;
    folders.set(item.module, [...(folders.get(item.module) ?? []), item]);
    for (const file of elements.get(item.id)?.files ?? []) exact.set(file, item);
  }
  const at = (id: string): DeadEnd | null => exact.get(id) ?? null;
  return {
    ...{ entries: deadEnds.entries, items, untraced: deadEnds.untraced },
    at,
    of: (id) => folders.get(id) ?? [at(id) ?? []].flat(),
    resolved: deadEndChanges.flatMap(({ id, status }) =>
      status === 'resolved' ? [shortOf(id)] : [],
    ),
    typesOnly: new Set(deadEnds.typesOnly),
  };
}

/** What the views show on a block or a card. `total` is the number of elements in a folder. */
export function describeDead(items: readonly DeadEnd[], total: number, canBreak: boolean): Dead | null {
  const [first] = items;
  if (!first) return null;
  const levels = [...new Set(items.map((item) => item.level))];
  return {
    levels,
    level: Math.max(...levels),
    word: total > 1 ? `${items.length} з ${total}` : (first.tag?.short ?? WORDS[first.level]),
    isTag: total <= 1 && first.tag !== null,
    isMaybe: items.every((item) => item.isMaybe),
    isCut: canBreak && items.some((item) => item.level > 1),
  };
}

/** Tells about a line that stands for one or many links. Null when no dead end starts any of them. */
export function describeDeadLinks(
  dead: DeadEnds,
  links: readonly Pick<ElementLink, 'from' | 'to' | 'status'>[],
): DeadLink | null {
  const levels = new Set<number>();
  let isWhole = false;
  for (const { from, to, status } of links) {
    const start = status === 'removed' ? null : dead.at(from);
    if (!start) continue;
    levels.add(start.level);
    isWhole ||= dead.at(to) !== null;
  }
  return levels.size > 0 ? { levels: [...levels], isWhole } : null;
}
